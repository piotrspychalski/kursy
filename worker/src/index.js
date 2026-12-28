// Kursy House of EBM — warstwa dostępu (Cloudflare Worker). (c) 2026 Piotr Spychalski · kod: MIT
// Bez zależności: WebCrypto, fetch, KV. Co robi:
//   POST /api/zaloguj        {email, wroc}      → link logowania e-mailem (Resend); w trybie DEV link wraca w odpowiedzi
//   POST /api/zaloguj/link   {t}                → wymiana linku z e-maila na sesję
//   POST /api/zaloguj/google {credential}       → sesja z tokenu Google Identity Services
//   GET  /api/ja                                → e-mail i uprawnienia zalogowanego
//   GET  /api/produkty                          → cennik (z produkty.json)
//   POST /api/kup            {produkt, wroc}    → adres Stripe Checkout (kurs, pakiet, abonament)
//   POST /api/kupiono        {s}                → po powrocie z Checkout: przyznaje dostęp i od razu loguje
//   POST /api/konto/portal   {wroc}             → Stripe Customer Portal (abonament, faktury)
//   POST /api/konto/zgody    {newsletter}       → zmiana zgody na newsletter (jedna, niezależna od konta)
//   POST /api/konto/odstap   {zakup, potwierdz: true} → odstąpienie od umowy (konsultacje przed upływem 14 dni, bez odbytych spotkań)
//   POST /api/konto/usun     {potwierdz: true}  → usunięcie konta; aktywny abonament jest od razu anulowany w Stripe
//   POST /api/uwagi          {zrodlo, tresc, …} → „Zgłoś uwagę” (kursy, SURGITOME): e-mail na info@, bez zapisu w KV i w logach
//   POST /api/ankieta        {kod, pola, data} → odpowiedzi SURGITOME-STUDY: e-mail na info@ z pełnym JSON, bez zapisu w KV i w logach
//   GET  /api/tresc/<kurs>                      → płatne lekcje (html, quiz, pliki) + podpisane filmy Bunny
//   GET  /api/plik/<kurs>/img|pliki/<nazwa>?x=&p= → obrazek/załącznik płatnej lekcji (KV/R2, podpisany link)
//   POST /api/stripe/webhook                    → checkout.session.completed, customer.subscription.*,
//                                                 invoice.paid (e-mail o pobraniu opłaty), invoice.payment_failed (e-mail),
//                                                 charge.refunded (pełny zwrot zdejmuje dostęp z tego zakupu)
//   GET|POST /api/postep/<kurs>, POST /api/quiz/<kurs>/<lekcja>, POST /api/certyfikat/<kurs>, GET /api/certyfikat/<numer> → src/certyfikaty.js
//   /api/admin/* → src/admin.js (tylko e-maile z sekretu ADMINI)
//   /api/admin/szkic*, /api/admin/poprawki/* → src/edytor.js (poprawki lekcji z przeglądarki, kursy robocze)
//   GET|POST /api/recenzje/<kurs>, /api/admin/recenzje → src/recenzje.js (recenzje z oceną 1–5, publikacja po zatwierdzeniu)
// Sesja: podpisany token (HMAC-SHA256, SEKRET) w nagłówku Authorization: Bearer; bez ciasteczek, więc działa też
// między domenami (strona na GitHub Pages, Worker na workers.dev).
// Cennik: worker/produkty.json (wspólny z build.js). Kursy spoza „platne” są otwarte dla wszystkich.
// Pakiet albo abonament z polem "kursy": [slug] obejmuje tylko te kursy (np. „Ścieżka EBM” = 101 + 201 + 302);
// bez tego pola — wszystkie płatne. Pakiet z "kursy" i bez "dni" przyznaje te kursy bezterminowo (jak zakup osobno).
// Usługi (cennik: „uslugi”, np. konsultacje) i pakiety z polem "konsultacje": n dodają prawo do n konsultacji 1 h;
// zużycie odnotowuje właściciel narzędziem tools/konsultacje.cjs. Usługa ma własne pole o 14 dniach (zgodaUsluga).
// Dane w KV (DOSTEP): k:<email> = konto (metadane u/o: założone, ostatnie logowanie); g:<email> = dostęp nadany w /admin/
// {kursy:{slug:{od,do,przez}}, zmiany}; u:<email> = {kursy:{slug:{od,zrodlo}}, wszystkie, abonament:{id,status,do,produkt,kursy}, klient,
//                     konsultacje:{kupione, wykorzystane, zakupy:[{zrodlo,ile,kiedy}], wizyty:[{kiedy,opis}]}}
//                     rabatAbonament:{kod, kiedy} = rabat na abonament już wykorzystany (raz na konto) · ab:<email> = otwarta kasa z tym rabatem
//                     op:<id subskrypcji> = {<id faktury>: {kiedy, kwota, zwrot?, zwrocona?}} = pobrane opłaty abonamentu (zostają po anulowaniu)
//                     arch:<email>:<znacznik> = skrócony zapis zakupów i zgód po usunięciu konta (nie daje dostępu, wygasa sam)
//                     sub:<id subskrypcji> = email · lim:<email> = licznik wysłanych linków
//                     plik:<slug>/img|pliki/<nazwa> = obrazek/załącznik płatnej lekcji (tools/wyslij_pliki.sh)
import TRESC, { PRODUKTY } from './tresc.gen.js'; // cennik i płatna treść: tools/tresc.cjs
import { obsluzCertyfikaty, usunDaneKursanta } from './certyfikaty.js'; // zapis postępu i certyfikaty: /api/postep/*, /api/certyfikat/*
import { obsluzAdmin, admini } from './admin.js'; // panel właściciela: /api/admin/* (lista kont, postęp, ręczny dostęp, ruch z GoatCountera)
import { obsluzEdytor } from './edytor.js'; // poprawki lekcji z przeglądarki i kursy robocze: /api/admin/szkic*, /api/admin/poprawki/*
import { obsluzRecenzje, usunRecenzje } from './recenzje.js'; // recenzje kursów: /api/recenzje/*, /api/admin/recenzje
import { obsluzRabaty, rabatWKasie, odnotujRabat, sprawdzKod, ZASADY_KODU_ABONAMENTU } from './rabaty.js'; // kody rabatowe: /api/rabat, /api/admin/rabaty*

const DZIEN = 86400;
const SESJA_S = 60 * DZIEN, LINK_S = 20 * 60, LINKOW_NA_GODZ = 5;
const enc = new TextEncoder();

// ── pomocnicze
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const zB64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const teraz = () => Math.floor(Date.now() / 1000);
const normEmail = e => String(e || '').trim().toLowerCase();
const okEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;
const rowne = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };

async function hmac(klucz, tekst) {
  const k = await crypto.subtle.importKey('raw', enc.encode(klucz), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(tekst));
}
export async function podpisz(env, dane) {
  const tresc = b64u(enc.encode(JSON.stringify(dane)));
  return `${tresc}.${b64u(await hmac(env.SEKRET, tresc))}`;
}
export async function sprawdzToken(env, token, typ) {
  const [tresc, podp] = String(token || '').split('.');
  if (!tresc || !podp) return null;
  if (!rowne(podp, b64u(await hmac(env.SEKRET, tresc)))) return null;
  let d; try { d = JSON.parse(new TextDecoder().decode(zB64u(tresc))); } catch (e) { return null; }
  return d && d.t === typ && d.x > teraz() ? d : null;
}

// ── odpowiedzi i CORS
function dozwolone(env) { return String(env.SITE || '').split(',').map(s => s.trim()).filter(Boolean); }
// Lokalny podgląd (localhost) tylko w trybie DEV (wrangler dev, .dev.vars); produkcyjny Worker przyjmuje wyłącznie adresy z SITE
const dozwolony = (env, o) => !!o && (dozwolone(env).includes(o) || (env.DEV === '1' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)));
// Formularze SURGITOME-STUDY działają na piotrspychalski.pl: ten adres (SITE_FORMULARZE) jest dopuszczony wyłącznie na trasach formularzy.
// Nie wpisujemy go do SITE, bo ta lista dotyczy też logowania, kasy i adresów powrotu.
const TRASY_FORMULARZY = ['/api/uwagi', '/api/ankieta'];
const dozwolonyFormularz = (env, req, o) => !!o && TRASY_FORMULARZY.includes(new URL(req.url).pathname)
  && String(env.SITE_FORMULARZE || '').split(',').map(s => s.trim()).includes(o);
function cors(env, req) {
  const o = req.headers.get('Origin');
  return dozwolony(env, o) || dozwolonyFormularz(env, req, o)
    ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' }
    : {};
}
// JSON API: bez ładowania czegokolwiek i bez osadzania w ramce (CORS i przekierowania Stripe idą osobnymi nagłówkami / w treści)
const json = (dane, status = 200, nagl = {}) => new Response(JSON.stringify(dane), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", ...nagl } });
class Blad extends Error { constructor(status, kod) { super(kod); this.status = status; this.kod = kod; } }

// Adres powrotu: tylko na dozwolone strony (np. https://houseofebm.com/kursy/)
function adresPowrotu(env, wroc) {
  let u; try { u = new URL(wroc); } catch (e) { throw new Blad(400, 'zly_adres'); }
  if (!dozwolony(env, u.origin)) throw new Blad(400, 'zly_adres');
  return u.origin + u.pathname;
}

// ── uprawnienia
const pusty = () => ({ kursy: {}, wszystkie: null, abonament: null, klient: null, zakupy: {}, zgody: {}, konsultacje: null });
// Dostęp nadany ręcznie w /admin/ leży osobno (g:<email>), żeby panel nigdy nie nadpisał zakupów zapisanych w tym samym
// czasie przez Stripe (KV nie ma transakcji). wczytaj() dokłada go jako rek.reczne, zapisz() go nie zapisuje do u:.
async function wczytaj(env, email) {
  const [u, g] = await Promise.all([env.DOSTEP.get('u:' + email, 'json'), env.DOSTEP.get('g:' + email, 'json')]);
  return { ...pusty(), ...(u || {}), reczne: (g && g.kursy) || {} };
}
// Metadane u:<email> (skrót dla listy w /admin/ bez czytania każdego rekordu): kursy kupione, pakiet, abonament, zakupy
// Zakupy testowe Stripe (sesja cs_test_…) nie liczą się do sprzedaży; v: 3 = skrót bez nich i z kodami r (starszy skrót: panel czyta rekord)
const zakupTestowy = id => /^cs_test_/.test(id);
// Kody rabatowe użyte przez konto (bez powtórzeń, od najnowszego, także z zakupów zwróconych); 10, bo metadane KV mają limit 1024 B
const uzyteKody = zakupy => [...new Set(Object.entries(zakupy || {}).filter(([id, x]) => !zakupTestowy(id) && x.rabat)
  .sort(([, a], [, b]) => (b.kiedy || 0) - (a.kiedy || 0)).map(([, x]) => x.rabat))].slice(0, 10);
export function skrot(r) {
  // Sprzedaż bez zakupów testowych, zwróconych (charge.refunded) i odstąpionych
  const z = Object.entries(r.zakupy || {}).filter(([id, x]) => !zakupTestowy(id) && !x.zwrot && !x.odstapiono).map(([, x]) => x), a = r.abonament;
  // s = suma w PLN, se = suma w EUR (tylko gdy są zakupy w euro; metadane KV mają limit 1024 B); waluty nie dodajemy
  const eur = y => String(y.waluta || 'pln').toLowerCase() === 'eur', suma = l => l.reduce((x, y) => x + (y.kwota || 0), 0);
  return { k: Object.keys(r.kursy || {}).filter(sl => r.kursy[sl].zrodlo !== 'admin'),
    w: r.wszystkie ? r.wszystkie.do || 0 : -1, a: a ? { s: a.status || null, d: a.do || null, k: kursyAbonamentu(a) } : null,
    z: z.length, s: suma(z.filter(y => !eur(y))), ...(z.some(eur) ? { se: suma(z.filter(eur)) } : {}), p: z.length ? Math.min(...z.map(y => y.kiedy || 0)) : null,
    t: Object.keys(r.zakupy || {}).filter(zakupTestowy).length, r: uzyteKody(r.zakupy), v: 3 };
}
async function zapisz(env, email, rek) {
  const { reczne, ...r } = rek;
  await env.DOSTEP.put('u:' + email, JSON.stringify(r), { metadata: skrot(r) });
}
// Abonament: opłacony okres (+1 dzień zapasu na webhook). Nieudana płatność (past_due): dostęp do 14 dni po terminie,
// w tym czasie Stripe ponawia próby; potem abonament wygasa (ustawienie w Stripe: anuluj po ostatniej próbie, 14 dni).
const ZWLOKA_S = 14 * DZIEN;
const abonamentAktywny = a => !!a && (['active', 'trialing'].includes(a.status) ? (!a.do || a.do + DZIEN > teraz())
  : a.status === 'past_due' ? (!a.do || a.do + ZWLOKA_S > teraz()) : false);
const platne = () => PRODUKTY.platne || [];
const zLogowaniem = () => PRODUKTY.logowanie || [];
// Wersje językowe: tools/tresc.cjs dopisuje je do platne/logowanie (tylko te z treścią); kursBazowy("ebm-201-en") = "ebm-201"
const kursBazowy = slug => (PRODUKTY.wersje || {})[slug] || slug;
// Pakiet „wszystkie kursy”: bezterminowy (do: null) albo na określony czas (pole dni w cenniku)
const pakietAktywny = w => !!w && (!w.do || w.do > teraz());
// Kurs kupiony (bez terminu) albo nadany ręcznie w panelu /admin/ (opcjonalnie do daty)
const kursAktywny = k => !!k && (!k.do || k.do > teraz());
// rek: zapis zalogowanego (null = niezalogowany). Kursy: publiczne, „logowanie” (darmowe po zalogowaniu), „platne”.
// Kursy objęte abonamentem: zapisane przy zakupie, inaczej z cennika; null = wszystkie płatne
function kursyAbonamentu(a) {
  if (Array.isArray(a.kursy)) return a.kursy;
  if (!a.produkt) return []; // abonament bez produktu: żadnych kursów (nie „wszystkie”)
  const p = a.produkt && produkt(a.produkt);
  return p && Array.isArray(p.kursy) ? p.kursy : null;
}
const abonamentDaje = (a, slug) => abonamentAktywny(a) && (() => { const k = kursyAbonamentu(a); return !k || k.includes(slug); })();
export function maDostep(rek, slug) {
  if (zLogowaniem().includes(slug)) return !!rek;
  if (!platne().includes(slug)) return true;
  // Wersja językowa (np. ebm-201-en) ma dostęp z kursu bazowego: zakup, nadanie ręczne, pakiet, abonament
  const b = kursBazowy(slug), reczne = rek && rek.reczne || {};
  return !!rek && !!(kursAktywny(rek.kursy[slug]) || kursAktywny(rek.kursy[b]) || kursAktywny(reczne[slug]) || kursAktywny(reczne[b])
    || pakietAktywny(rek.wszystkie) || abonamentDaje(rek.abonament, b));
}
// Płatny dostęp do czegokolwiek (kupiony kurs, aktywny pakiet albo abonament): warunek certyfikatu kursu bezpłatnego
// (przez maDostep, więc obejmuje każdą formę zakupu: kurs, pakiet, ścieżkę, abonament)
const platnyDostep = rek => !!rek && platne().some(s => maDostep(rek, s));
const wszystkieKursy = () => [...platne(), ...zLogowaniem()];
const nazwy = p => ({ nazwa: (p && p.nazwa) || null, ...(p && p.nazwa_en ? { nazwa_en: p.nazwa_en } : {}) });
// Właściciel (sekret ADMINI): odtwarzacz pokazuje mu edytor lekcji i kursy robocze. To tylko wygląd strony, uprawnienia sprawdza każda trasa.
const rolaAdmina = (env, email) => admini(env).includes(email) ? { admin: true } : {};
function podsumowanie(email, rek) {
  return { email, kursy: wszystkieKursy().filter(s => maDostep(rek, s)),
    wszystkie: rek.wszystkie ? { do: rek.wszystkie.do || null, aktywny: pakietAktywny(rek.wszystkie) } : null,
    zgody: { newsletter: !!(rek.zgody.newsletter && rek.zgody.newsletter.tak) },
    regulamin: rek.regulamin ? rek.regulamin.wersja : null,
    odstapienie: doOdstapienia(rek),
    abonament: rek.abonament ? { status: rek.abonament.status, do: rek.abonament.do, aktywny: abonamentAktywny(rek.abonament),
      ...nazwy(produkt(rek.abonament.produkt)), kursy: kursyAbonamentu(rek.abonament) } : null,
    konsultacje: rek.konsultacje ? { kupione: rek.konsultacje.kupione, wykorzystane: rek.konsultacje.wykorzystane,
      zostalo: Math.max(0, rek.konsultacje.kupione - rek.konsultacje.wykorzystane) } : null,
    portal: !!(rek.klient || rek.klientEur) };
}

// Ceny w euro na stronach angielskich (PRICING, 24.12.2026): włącza je "cenyEUR": true w produkty.json, dopiero po zmianie
// Regulaminu. Walutę wybiera Worker według języka strony kursu; kwota zawsze z cennika, nigdy z przeglądarki.
export const walutaDla = jezyk => PRODUKTY.cenyEUR === true && jezyk === 'en' ? 'eur' : 'pln';

// Produkt z cennika: "kurs:ebm-302", "pakiet:rok", "abonament:…", "usluga:konsultacja"; waluta 'eur' → cena_eur (bez niej: brak produktu)
export function produkt(id, waluta = 'pln') {
  const [rodzaj, klucz] = String(id || '').split(':');
  const z = { kurs: PRODUKTY.produkty, pakiet: PRODUKTY.pakiety, abonament: PRODUKTY.abonamenty, usluga: PRODUKTY.uslugi }[rodzaj];
  const p = z && Object.prototype.hasOwnProperty.call(z, klucz) ? z[klucz] : null;
  if (rodzaj === 'kurs' && !platne().includes(klucz)) return null;
  if (p && rodzaj === 'usluga' && !(p.konsultacje > 0)) return null;
  if (p && p.kursy && !(Array.isArray(p.kursy) && p.kursy.length && p.kursy.every(s => platne().includes(s)))) return null;
  if (!(p && p.cena > 0)) return null;
  if (waluta === 'eur') return p.cena_eur > 0 ? { id: `${rodzaj}:${klucz}`, rodzaj, klucz, ...p, cena: p.cena_eur, waluta: 'eur' } : null;
  return { id: `${rodzaj}:${klucz}`, rodzaj, klucz, waluta: 'pln', ...p };
}

// ── Stripe (REST, application/x-www-form-urlencoded)
function formularz(obj, pref = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    const n = pref ? `${pref}[${k}]` : k;
    if (typeof v === 'object') formularz(v, n, out); else out.append(n, String(v));
  }
  return out;
}
async function stripe(env, metoda, sciezka, dane) {
  const r = await fetch('https://api.stripe.com/v1/' + sciezka, {
    method: metoda,
    headers: { Authorization: `Bearer ${env.STRIPE_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Stripe-Version': '2024-06-20' },
    body: dane ? formularz(dane).toString() : undefined,
  });
  const d = await r.json();
  if (!r.ok) { console.error('stripe', sciezka, r.status, d.error && d.error.message); throw Object.assign(new Blad(502, 'stripe'), { stripe: r.status }); }
  return d;
}

// Weryfikacja podpisu webhooka (nagłówek Stripe-Signature: t=…,v1=…), tolerancja 5 min
export async function sprawdzPodpisStripe(sekret, cialo, naglowek, tol = 300) {
  const cz = Object.fromEntries(String(naglowek || '').split(',').map(x => x.split('=')).filter(x => x.length === 2).map(([a, b]) => [a.trim(), b.trim()]));
  const v1 = String(naglowek || '').split(',').map(x => x.trim()).filter(x => x.startsWith('v1=')).map(x => x.slice(3));
  if (!cz.t || !v1.length || Math.abs(teraz() - +cz.t) > tol) return false;
  const oczek = hex(await hmac(sekret, `${cz.t}.${cialo}`));
  return v1.some(s => rowne(s, oczek));
}

// Rabat na abonament: raz na konto, dowolnym kodem (także kodem innego partnera), tylko po zalogowaniu i bez trwającego abonamentu.
// Zwrot albo anulowanie nie przywraca rabatu.
async function wymagajRabatuAbonamentu(env, email) {
  if (!email) throw new Blad(401, 'kod_abonament_logowanie');
  const rek = await wczytaj(env, email);
  if (rek.rabatAbonament || Object.values(rek.zakupy).some(z => z.rabat && z.abonament)) throw new Blad(409, 'kod_abonament_uzyty');
  if (abonamentAktywny(rek.abonament)) throw new Blad(409, 'abonament_trwa');
}
// Najwyżej jedna otwarta kasa z rabatem na abonament: poprzednią zamykamy, żeby nie dało się opłacić dwóch (ab:<email> = id sesji, 25 h)
async function zamknijKaseAbonamentu(env, email) {
  const id = await env.DOSTEP.get('ab:' + email);
  if (!id) return;
  const ses = await stripe(env, 'GET', 'checkout/sessions/' + id);
  if (ses.status === 'complete') throw new Blad(409, 'kod_abonament_uzyty'); // zapłacona, webhook jeszcze nie dotarł
  if (ses.status === 'open') await stripe(env, 'POST', `checkout/sessions/${id}/expire`);
}

// Przyznanie dostępu po zakończonej płatności (z webhooka albo po powrocie z Checkout; idempotentne)
async function przyznaj(env, sesja) {
  const email = normEmail(sesja.customer_details && sesja.customer_details.email || sesja.customer_email);
  const p = produkt(sesja.metadata && sesja.metadata.produkt);
  if (!email || !p) throw new Blad(400, 'sesja_bez_danych');
  if (sesja.status !== 'complete' || !['paid', 'no_payment_required'].includes(sesja.payment_status)) return { email, przyznano: false };
  const rek = await wczytaj(env, email);
  if (rek.zakupy[sesja.id]) return { email, przyznano: true, nowy: false }; // już przyznane (webhook i powrót z Checkout)
  // Zakup z usuniętego konta: ponowione zdarzenie Stripe albo stary adres ?kupiono= nie może przywrócić dostępu
  if (/^cs_/.test(sesja.id) && await wArchiwum(env, email, a => a.zakupy[sesja.id])) return { email, przyznano: false, usuniete: true };
  const od = teraz(), zrodlo = sesja.id;
  // Klient Stripe osobno dla każdej waluty: Stripe nie łączy walut w abonamentach jednego klienta (ceny w EUR, 24.12)
  if (sesja.customer) rek[String(sesja.currency || '').toLowerCase() === 'eur' ? 'klientEur' : 'klient'] = sesja.customer;
  // Zakup zastępuje dostęp nadany ręcznie w /admin/ (ten mógł mieć termin); wcześniejszy zakup zostaje
  const kup = sl => { const k = rek.kursy[sl]; rek.kursy[sl] = k && k.zrodlo !== 'admin' ? k : { od, zrodlo }; };
  if (p.rodzaj === 'kurs') kup(p.klucz);
  else if (p.rodzaj === 'pakiet' && p.kursy && !p.dni) for (const sl of p.kursy) kup(sl);
  else if (p.rodzaj === 'pakiet') {
    // Kolejny pakiet czasowy przedłuża dostęp od końca obecnego
    const w = rek.wszystkie, start = pakietAktywny(w) && w.do ? w.do : od;
    rek.wszystkie = p.dni ? { od: (w && w.od) || od, do: start + p.dni * DZIEN, zrodlo } : { od, do: null, zrodlo };
    if (pakietAktywny(w) && !w.do) rek.wszystkie = w; // bezterminowy zostaje
  }
  else if (p.rodzaj === 'abonament' && sesja.subscription) {
    const subId = typeof sesja.subscription === 'string' ? sesja.subscription : sesja.subscription.id;
    const sub = typeof sesja.subscription === 'object' ? sesja.subscription : await stripe(env, 'GET', 'subscriptions/' + subId);
    rek.abonament = { id: subId, status: sub.status, do: koniecOkresu(sub), produkt: p.id, kursy: p.kursy || null, ...anulowanyNaKoniec(sub) };
    await env.DOSTEP.put('sub:' + subId, email);
    // Pierwsza opłata (kolejne zapisuje invoice.paid, zdarzenieFaktury)
    const fv = sesja.invoice && (sesja.invoice.id || sesja.invoice);
    await zapiszOplate(env, subId, fv || sesja.id, sesja.amount_total ?? p.cena, od);
  }
  // Konsultacje (kupione jako usługa albo dodane w pakiecie): prawo do n godzin, zużycie odnotowuje właściciel (tools/konsultacje.cjs)
  if (p.konsultacje > 0) {
    const k = rek.konsultacje || { kupione: 0, wykorzystane: 0, zakupy: [], wizyty: [] };
    k.kupione += p.konsultacje; k.zakupy.push({ zrodlo, ile: p.konsultacje, kiedy: od });
    rek.konsultacje = k;
  }
  const md = sesja.metadata || {};
  rek.zakupy[sesja.id] = { produkt: p.id, nazwa: p.nazwa, kwota: sesja.amount_total ?? p.cena, waluta: sesja.currency || p.waluta, kiedy: od,
    do: p.rodzaj === 'pakiet' && !(p.kursy && !p.dni) ? rek.wszystkie.do : null, abonament: p.rodzaj === 'abonament' ? p.interwal : null,
    zgoda14: md.zgoda_14dni || null, konsultacje: p.konsultacje || 0, zgodaUsluga: md.zgoda_usluga || null, regulamin: md.regulamin || null, rabat: md.rabat || null, ...(p.rodzaj === 'abonament' && rek.abonament ? { subskrypcja: rek.abonament.id } : {}), ...(md.rabat_warunki ? { rabatWarunki: md.rabat_warunki } : {}) };
  if (md.rabat) await odnotujRabat(env, md.rabat);
  if (md.rabat && p.rodzaj === 'abonament') {
    rek.rabatAbonament = { kod: md.rabat, kiedy: od };
    // E-mail w Stripe może być inny niż konto, które otworzyło kasę (zmiana w Portalu): rabat zużywa też to konto
    const konto = normEmail(md.konto);
    if (konto && konto !== email) { const r2 = await wczytaj(env, konto); r2.rabatAbonament = rek.rabatAbonament; await zapisz(env, konto, r2); }
  }
  if (md.regulamin && (!rek.regulamin || rek.regulamin.wersja !== md.regulamin)) rek.regulamin = { wersja: md.regulamin, data: new Date(od * 1000).toISOString(), zrodlo: 'zakup' };
  // Konsultacja dołączona do pakietu treści to bezpłatny dodatek (nie część ceny), więc bez pola 14 dni dla usługi
  if (p.rodzaj !== 'usluga') rek.zakupy[sesja.id].gratis = !!p.konsultacje;
  if (md.jezyk === 'en') rek.zakupy[sesja.id].jezyk = 'en';
  await zapisz(env, email, rek);
  // Język kolejnych e-maili Stripe (paragony, odnowienia abonamentu) według języka kasy; błąd nie blokuje dostępu
  const kl = typeof sesja.customer === 'string' ? sesja.customer : sesja.customer && sesja.customer.id;
  if (kl) try { await stripe(env, 'POST', `customers/${kl}`, { preferred_locales: { 0: jezykKasy(md.jezyk) } }); } catch (e) { console.error('preferred_locales', e.message); }
  try { await potwierdzenieZakupu(env, email, rek.zakupy[sesja.id], sesja.id); } catch (e) { console.error('potwierdzenie', e.message); }
  await powiadomOZakupie(env, email, rek.zakupy[sesja.id], sesja.id, Object.keys(rek.zakupy).length === 1);
  return { email, przyznano: true, nowy: true };
}

const OKRES_TXT = { month: 'miesiąc', year: 'rok' };
// Język kasy i e-maili Stripe: 'pl' (domyślnie) albo 'en' (zakup ze strony angielskiej wersji kursu)
const jezykKasy = j => j === 'en' ? 'en' : 'pl';
const nazwaWJezyku = (p, j) => (j === 'en' && p.nazwa_en) || p.nazwa;
const zlote = (kwota, waluta) => `${(kwota / 100).toFixed(2).replace('.', ',')} ${String(waluta || 'pln').toUpperCase() === 'PLN' ? 'zł' : String(waluta).toUpperCase()}`;
// E-mail z potwierdzeniem zawarcia umowy i żądania dostępu przed upływem 14 dni (trwały nośnik). TEKST DO SPRAWDZENIA PRZEZ PRAWNIKA.
export function trescPotwierdzenia(env, z) {
  if (z.jezyk === 'en') return trescPotwierdzeniaEn(env, z);
  const data = d => new Date(d * 1000).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' });
  const sprzedawca = env.SPRZEDAWCA || 'House of EBM';
  const linie = [
    'Dziękujemy za zakup w House of EBM.',
    '',
    String(z.produkt || '').startsWith('usluga:') ? 'Potwierdzamy zawarcie umowy o świadczenie usługi:' : 'Potwierdzamy zawarcie umowy o dostarczanie treści cyfrowych:',
    `- produkt: ${z.nazwa}`,
    z.kwota === 0 && z.rabat ? `- cena: ${zlote(0, z.waluta)} (${(produkt(z.produkt, z.waluta) || {}).cena ? `cena regularna ${zlote(produkt(z.produkt, z.waluta).cena, z.waluta)}, ` : ''}kod rabatowy ${z.rabat}, bez płatności)` : `- cena: ${zlote(z.kwota, z.waluta)} (zapłacono)`,
    ...(z.rabatWarunki ? [`- kod rabatowy ${z.rabat}: ${z.rabatWarunki}`, `- zasady kodu: ${ZASADY_KODU_ABONAMENTU.pl}`] : []),
    `- data zawarcia umowy: ${data(z.kiedy)}`,
    String(z.produkt || '').startsWith('usluga:') ? null : z.abonament ? `- abonament odnawiany automatycznie co ${OKRES_TXT[z.abonament] || z.abonament}; anulujesz go w każdej chwili w Koncie („Zarządzaj abonamentem”), ze skutkiem na koniec opłaconego okresu`
      : z.do ? `- dostęp do: ${new Date(z.do * 1000).toLocaleDateString('pl-PL', { timeZone: 'Europe/Warsaw' })}` : '- dostęp: bez ograniczenia czasu',
    '',
    ...(z.konsultacje ? [z.gratis
      ? `- w Pakiecie bezpłatnie dodajemy ${z.konsultacje} h konsultacji indywidualnej, do wykorzystania w ciągu 365 dni; termin ustalimy e-mailem (napisz na info@houseofebm.com)`
      : `- konsultacje 1 h: ${z.konsultacje}; termin ustalimy e-mailem (napisz na info@houseofebm.com)`] : []),
    '',
    // Teksty zgód 13.12 (rozdz. 3): treść cyfrowa zawsze z żądaniem dostępu od razu (pole wymagane przy zakupie)
    ...(z.zgoda14 ? [`Przed ${z.kwota === 0 ? 'zawarciem umowy' : 'zapłatą'} (${data(Date.parse(z.zgoda14) / 1000)}) zażądałeś(-aś) rozpoczęcia dostępu przed upływem 14 dni na odstąpienie od umowy i przyjąłeś(-ęłaś) do wiadomości, że tracisz wtedy prawo odstąpienia. Dostęp rozpoczął się ${data(z.kiedy)}, więc prawo odstąpienia od tej umowy wygasło.`, ''] : []),
    ...(z.konsultacje && !z.gratis ? [z.zgodaUsluga
      ? `Zażądałeś(-aś) rozpoczęcia konsultacji przed upływem 14 dni na odstąpienie od umowy (${data(Date.parse(z.zgodaUsluga) / 1000)}). Możesz nadal odstąpić od umowy; zapłacisz wtedy za konsultacje odbyte do tej chwili, proporcjonalnie do ceny. Po odbyciu wszystkich konsultacji (${z.konsultacje}) prawo odstąpienia wygaśnie. Propozycję pierwszego terminu wyślemy w ciągu 5 dni roboczych.`
      : 'Masz 14 dni od dnia zawarcia umowy na odstąpienie od niej bez podania przyczyny. Pierwszą konsultację wyznaczymy po upływie tych 14 dni.', ''] : []),
    `Kursy: ${env.ADRES_KURSOW || 'https://houseofebm.com/kursy/'} (zaloguj się tym adresem e-mail).`,
    // Brzmienie: sesja prawne (Regulamin § 10 ust. 5, Teksty zgód pkt 3)
    z.kwota === 0 ? null : FAKTURA_NA_ZADANIE,  // bez płatności nie ma potwierdzenia Stripe ani faktury
    '',
    `Sprzedawca: ${sprzedawca}`,
    'Kontakt: info@houseofebm.com',
  ];
  return { subject: `Potwierdzenie zakupu: ${z.nazwa}`, text: linie.filter(x => x !== null).join('\n').replace(/\n{3,}/g, '\n\n'), zalaczniki: zalacznikiUmowy(env) };
}
// Potwierdzenie po angielsku (zakup ze strony wersji EN): tekst dosłownie z zgody-en.md pkt 3 (PRAWNE, 16.12),
// daty i kwoty po angielsku („PLN 249.00”, „€79.00”, „16 December 2026”). Wiąże polski Regulamin, więc w załącznikach oba języki.
const kwotaEn = (gr, waluta) => String(waluta || 'pln').toLowerCase() === 'eur' ? `€${(gr / 100).toFixed(2)}` : `PLN ${(gr / 100).toFixed(2)}`;
const dataEn = (d, czas) => new Date(d * 1000).toLocaleString('en-GB', { timeZone: 'Europe/Warsaw', day: 'numeric', month: 'long', year: 'numeric', ...(czas ? { hour: '2-digit', minute: '2-digit' } : {}) });
export function trescPotwierdzeniaEn(env, z) {
  const p = produkt(z.produkt, String(z.waluta || 'pln').toLowerCase()) || {}, usluga = String(z.produkt || '').startsWith('usluga:'), nazwa = nazwaWJezyku({ nazwa: z.nazwa, ...p }, 'en');
  const sprzedawca = env.SPRZEDAWCA_EN || env.SPRZEDAWCA || 'House of EBM';
  const linie = [
    'Hello,',
    '',
    'thank you for your purchase. We confirm that the contract has been concluded:',
    `- Product: ${nazwa}`,
    z.kwota === 0 && z.rabat ? `- Price: ${kwotaEn(0, z.waluta)} (regular price ${kwotaEn(p.cena || 0, z.waluta)}, discount code ${z.rabat}, no payment)`
      : `- Price: ${kwotaEn(z.kwota, z.waluta)} (final price; the Seller is exempt from VAT under Article 113(1) of the Polish VAT Act), paid on ${dataEn(z.kiedy)}`,
    ...(z.rabatWarunki ? [`- Discount code ${z.rabat}: ${z.rabatWarunki}`, `- Code terms: ${ZASADY_KODU_ABONAMENTU.en}`] : []),
    `- Date of the contract: ${dataEn(z.kiedy)}`,
    usluga ? null : z.abonament ? `- Access: Subscription renewing automatically every ${z.abonament === 'year' ? 'year' : 'month'}; cancel at any time in your Account (“Manage subscription”), effective at the end of the paid period`
      : z.do ? `- Access: from ${dataEn(z.kiedy)} to ${dataEn(z.do)}` : `- Access: unlimited, from ${dataEn(z.kiedy)}`,
    `- Seller: ${sprzedawca}, info@houseofebm.com`,
    '',
    ...(z.konsultacje && z.gratis ? ['With the Package we add a free 1-hour individual consultation, to be used within 365 days.', ''] : []),
    ...(z.zgoda14 ? [`Before ${z.kwota === 0 ? 'concluding the contract' : 'payment'} (${dataEn(Date.parse(z.zgoda14) / 1000, true)}) you requested that access start before the end of the 14-day withdrawal period and acknowledged that you would then lose your right of withdrawal. Access started on ${dataEn(z.kiedy, true)}, so your right to withdraw from this contract has expired.`, ''] : []),
    ...(z.konsultacje && !z.gratis ? [z.zgodaUsluga
      ? `You requested that the consultations start before the end of the 14-day withdrawal period (${dataEn(Date.parse(z.zgodaUsluga) / 1000)}). You can still withdraw from the contract; you will then pay for the consultations held up to that moment, in proportion to the price. Once all consultations (${z.konsultacje}) have been held, the right of withdrawal will expire. We will propose the first date within 5 working days.`
      : 'You have 14 days from the date of the contract to withdraw from it without giving any reason. We will schedule your first consultation after these 14 days.', ''] : []),
    `Courses: ${env.ADRES_KURSOW || 'https://houseofebm.com/kursy/'} (sign in with this e-mail address).`,
    '',
    z.kwota === 0 ? null : 'Stripe will also send a payment confirmation. We will issue an invoice (without VAT) on request: reply to this e-mail and give us your invoice details (for a company: VAT/tax number).',
    z.kwota === 0 ? null : '',
    'Complaints: info@houseofebm.com.',
  ];
  return { subject: `Purchase confirmation: ${nazwa} – House of EBM`, text: linie.filter(x => x !== null).join('\n').replace(/\n{3,}/g, '\n\n'), zalaczniki: zalacznikiUmowy(env, 'en') };
}
// Trwały nośnik: Regulamin w wersji z dnia zakupu i wzór formularza odstąpienia jako PDF (Resend pobiera je z adresu).
// Nowa wersja Regulaminu = nowy plik (stary zostaje pod swoim adresem) i nowy adres w wrangler.toml.
// Po angielsku: tłumaczenia (Terms, Withdrawal form) i wiążące wersje polskie.
export function zalacznikiUmowy(env, jezyk) {
  const pl = [['Regulamin-House-of-EBM.pdf', env.REGULAMIN_PDF], ['Formularz-odstapienia-od-umowy.pdf', env.FORMULARZ_PDF]];
  return (jezyk === 'en' ? [['Terms-of-Service-House-of-EBM.pdf', env.TERMS_PDF], pl[0], ['Withdrawal-form.pdf', env.WITHDRAWAL_PDF], pl[1]] : pl)
    .filter(([, url]) => url).map(([filename, path]) => ({ filename, path }));
}
// Zakupy, od których można jeszcze odstąpić w Koncie: sama usługa (konsultacje), mniej niż 14 dni od zakupu,
// żadne spotkanie z tej puli się nie odbyło. Treści cyfrowe: prawo wygasa z rozpoczęciem dostępu (pole 14 dni).
export function doOdstapienia(rek) {
  const k = rek.konsultacje, zostalo = k ? k.kupione - k.wykorzystane : 0;
  return Object.entries(rek.zakupy || {}).filter(([, z]) => {
    const p = produkt(z.produkt);
    return p && p.rodzaj === 'usluga' && !z.odstapiono && teraz() - z.kiedy < 14 * DZIEN && z.konsultacje > 0 && zostalo >= z.konsultacje;
  }).map(([id, z]) => ({ id, ...nazwy({ ...produkt(z.produkt), nazwa: z.nazwa }), kwota: z.kwota, waluta: z.waluta, kiedy: z.kiedy }));
}
export function trescOdstapienia(env, z) {
  // Po angielsku: zgody-en.md pkt 4 (PRAWNE, 16.12)
  if (z.jezyk === 'en') return { subject: 'We have received your withdrawal from the contract – House of EBM',
    text: [`On ${dataEn(z.odstapiono)} we received your notice of withdrawal from the contract: ${nazwaWJezyku({ nazwa: z.nazwa, ...(produkt(z.produkt) || {}) }, 'en')}, concluded on ${dataEn(z.kiedy)}. The consultations from this purchase have been cancelled. We will refund ${kwotaEn(z.kwota, z.waluta)} using the same payment method no later than 14 days after receiving your notice.`,
      '', `Seller: ${env.SPRZEDAWCA_EN || env.SPRZEDAWCA || 'House of EBM'}`, 'Contact: info@houseofebm.com'].join('\n') };
  const data = d => new Date(d * 1000).toLocaleDateString('pl-PL', { timeZone: 'Europe/Warsaw' });
  return { subject: 'Otrzymaliśmy odstąpienie od umowy – House of EBM',
    text: [`Otrzymaliśmy ${data(z.odstapiono)} Twoje oświadczenie o odstąpieniu od umowy: ${z.nazwa}, zawartej ${data(z.kiedy)}. Konsultacje z tego zakupu zostały anulowane. Zwrócimy ${zlote(z.kwota, z.waluta)} tą samą metodą płatności najpóźniej w ciągu 14 dni od otrzymania oświadczenia.`,
      '', `Sprzedawca: ${env.SPRZEDAWCA || 'House of EBM'}`, 'Kontakt: info@houseofebm.com'].join('\n') };
}
async function potwierdzenieOdstapienia(env, email, id, z) {
  const m = trescOdstapienia(env, z), klucz = await kluczResend(env);
  if (!klucz) { console.log('odstąpienie (brak klucza Resend):', id); return; }
  await mail(env, klucz, email, m.subject, m.text);
  await mail(env, klucz, 'info@houseofebm.com', `Odstąpienie od umowy: ${email}`,
    `${email} odstąpił(a) od umowy: ${z.nazwa}, ${zlote(z.kwota, z.waluta)}.\nZakup w Stripe: ${id}\nZwróć pieniądze w Stripe (Płatności → ta płatność → Zwrot) najpóźniej w ciągu 14 dni.`);
}
async function potwierdzenieZakupu(env, email, z, id) {
  const m = trescPotwierdzenia(env, z);
  const klucz = await kluczResend(env);
  if (!klucz) { console.log('potwierdzenie zakupu (brak klucza Resend):', m.subject); return; }
  await mail(env, klucz, email, m.subject, m.text, null, m.zalaczniki, id ? `potwierdzenie/${id}` : null);
}
// ── powiadomienia dla właściciela o nowym koncie i nowym zakupie (Piotr, 28.12.2026) na info@. Błąd wysyłki nigdy nie blokuje
// logowania ani dostępu. W logach bez adresów e-mail. Odnowień abonamentu nie zgłaszamy (to nie nowy zakup).
const czasPL = t => new Date(t * 1000).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', dateStyle: 'short', timeStyle: 'short' });
async function powiadom(env, email, subject, wiersze, idem) {
  try {
    const klucz = await kluczResend(env);
    if (!klucz) return;
    const skrotId = hex(await crypto.subtle.digest('SHA-256', enc.encode(idem))).slice(0, 32);
    await mail(env, klucz, env.POWIADOMIENIA || 'info@houseofebm.com', subject, wiersze.filter(Boolean).join('\n'), null, null, `powiadomienie/${skrotId}`, { odpowiedz: email, cicho: true });
  } catch (e) { console.error('powiadomienie', e && e.message); }
}
const powiadomOKoncie = (env, email, rek, t) => powiadom(env, email, `Nowe konto: ${email}`, [
  `E-mail: ${email}`, `Założone: ${czasPL(t)}`, `Newsletter: ${rek.zgody && rek.zgody.newsletter && rek.zgody.newsletter.tak ? 'tak' : 'nie'}`,
  '', 'Lista kont: https://houseofebm.com/admin/'], `konto:${email}`);
const powiadomOZakupie = (env, email, z, id, pierwszy) => {
  const kwota = z.kwota === 0 ? '0 zł (kod)' : zlote(z.kwota, z.waluta), stripeId = /^cs_/.test(id);
  return powiadom(env, email, `${zakupTestowy(id) ? 'TEST · ' : ''}Nowy zakup: ${z.nazwa}, ${kwota}`, [
    `Produkt: ${z.nazwa}`, `Kwota: ${kwota}${z.abonament ? ` / ${OKRES_TXT[z.abonament] || z.abonament}` : ''}`, `Kupujący: ${email}${pierwszy ? ' (pierwszy zakup)' : ' (kolejny zakup)'}`,
    `Kiedy: ${czasPL(z.kiedy)}`, z.rabat ? `Kod rabatowy: ${z.rabat}` : '', `Strona: ${z.jezyk === 'en' ? 'angielska' : 'polska'}`,
    z.konsultacje ? `Konsultacje do umówienia: ${z.konsultacje} h` : '', stripeId ? `Zakup w Stripe: ${id}` : 'Bez płatności w Stripe',
  ], `zakup:${id}`);
};
// Klucz Resend: sekret Workera RESEND_KEY (tekst, też .dev.vars) albo powiązanie RESEND z Cloudflare Secrets Store (.get())
async function kluczResend(env) {
  if (env.RESEND_KEY) return env.RESEND_KEY;
  if (env.RESEND && typeof env.RESEND.get === 'function') {
    try { return await env.RESEND.get(); } catch (e) { console.error('Secrets Store: Resend', e && e.message); }
  }
  return null;
}
// klucz idempotencji (Resend, 24 h): ten sam e-mail wysłany dwa razy (np. webhook i powrót z Checkout równocześnie) wychodzi raz
// odpowiedz: adres „Odpowiedz do” (domyślnie info@); naglowki: dodatkowe nagłówki e-maila; cicho: w logu tylko status, bo odpowiedź Resend może powtórzyć dane z wiadomości
async function mail(env, klucz, do_, subject, text, html, zalaczniki, idem, { odpowiedz = 'info@houseofebm.com', cicho = false, naglowki = null } = {}) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${klucz}`, 'Content-Type': 'application/json', ...(idem ? { 'Idempotency-Key': idem } : {}) },
    body: JSON.stringify({ from: env.MAIL_OD || 'House of EBM <kursy@houseofebm.com>', to: [do_], reply_to: odpowiedz, subject, text, ...(html ? { html } : {}), ...(zalaczniki && zalaczniki.length ? { attachments: zalaczniki } : {}), ...(naglowki ? { headers: naglowki } : {}) }),
  });
  if (!r.ok) { console.error('resend', r.status, cicho ? '' : await r.text()); throw new Blad(502, 'mail'); }
}
const koniecOkresu = sub => sub.current_period_end || (sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].current_period_end) || null;
// Anulowany, działa do końca opłaconego okresu (kolejnej opłaty nie będzie); nowsze wersje API podają samo cancel_at
const anulowanyNaKoniec = sub => sub.cancel_at_period_end || sub.cancel_at ? { koniec: true } : {};

// E-maile abonamentu: potwierdzenie każdego pobrania opłaty (odnowienie) i informacja o nieudanej płatności
const FAKTURA_NA_ZADANIE = 'Potwierdzenie płatności wyśle osobno Stripe. Fakturę (bez VAT – sprzedawca zwolniony z VAT na podstawie art. 113 ust. 1 ustawy o VAT) wystawimy na Twoje żądanie: napisz na info@houseofebm.com albo odpowiedz na tego e-maila i podaj dane do faktury (przy zakupie na firmę – NIP).';

// Po angielsku: kupujący ze strony EN (zakup z jezyk: 'en') albo abonament w euro. Treść jak wersja polska.
export function trescFakturyEn(env, typ, inv, nazwa) {
  const kwota = kwotaEn(typ === 'oplacona' ? inv.amount_paid : inv.amount_due, inv.currency);
  const okres = inv.lines && inv.lines.data && inv.lines.data[0] && inv.lines.data[0].period;
  const konto = env.ADRES_KURSOW || 'https://houseofebm.com/kursy/';
  const stopka = ['', `You can cancel the Subscription at any time: ${konto} → Account → “Manage subscription”.`, `Seller: ${env.SPRZEDAWCA_EN || env.SPRZEDAWCA || 'House of EBM'}`, 'Contact: info@houseofebm.com'];
  if (typ === 'oplacona') return { subject: `Subscription payment received: ${nazwa} – House of EBM`, text: [
    `We have charged the payment for your subscription ${nazwa}: ${kwota} (final price; the Seller is exempt from VAT under Article 113(1) of the Polish VAT Act).`,
    okres ? `Paid period: ${dataEn(okres.start)} – ${dataEn(okres.end)}.` : '',
    'Stripe will also send a payment confirmation. We will issue an invoice (without VAT) on request: reply to this e-mail and give us your invoice details (for a company: VAT/tax number).', ...stopka].filter(x => x !== '').join('\n') };
  return { subject: `Subscription payment failed: ${nazwa} – House of EBM`, text: [
    `We could not charge the payment of ${kwota} for your subscription ${nazwa}.`,
    'We will try again in the next few days. You can also change your card or pay right away in your Account (“Manage subscription”).',
    inv.hosted_invoice_url ? `Pay now: ${inv.hosted_invoice_url}` : '',
    'If the payment does not succeed within 14 days, the Subscription will end, and with it access to the courses it covers (courses bought separately, certificates and progress stay).',
    ...stopka].filter(x => x !== '').join('\n') };
}
export function trescFaktury(env, typ, inv, nazwa, jezyk) {
  if (jezyk === 'en' || String(inv.currency || '').toLowerCase() === 'eur') return trescFakturyEn(env, typ, inv, nazwa);
  const kwota = zlote(typ === 'oplacona' ? inv.amount_paid : inv.amount_due, inv.currency);
  const dzien = d => d ? new Date(d * 1000).toLocaleDateString('pl-PL', { timeZone: 'Europe/Warsaw' }) : '';
  const okres = inv.lines && inv.lines.data && inv.lines.data[0] && inv.lines.data[0].period;
  const konto = env.ADRES_KURSOW || 'https://houseofebm.com/kursy/';
  const stopka = ['', `Abonament anulujesz w każdej chwili: ${konto} → Konto → „Zarządzaj abonamentem”.`, `Sprzedawca: ${env.SPRZEDAWCA || 'House of EBM'}`, 'Kontakt: info@houseofebm.com'];
  if (typ === 'oplacona') return { subject: `Pobraliśmy opłatę za abonament: ${nazwa}`, text: [
    `Pobraliśmy opłatę za abonament ${nazwa}: ${kwota}.`,
    okres ? `Opłacony okres: ${dzien(okres.start)} – ${dzien(okres.end)}.` : '',
    FAKTURA_NA_ZADANIE, ...stopka].filter(x => x !== '').join('\n') };
  return { subject: `Nie udało się pobrać opłaty za abonament: ${nazwa}`, text: [
    `Nie udało się pobrać opłaty ${kwota} za abonament ${nazwa}.`,
    'Spróbujemy ponownie w najbliższych dniach. Możesz też od razu zmienić kartę albo zapłacić w Koncie („Zarządzaj abonamentem”).',
    inv.hosted_invoice_url ? `Zapłać teraz: ${inv.hosted_invoice_url}` : '',
    'Jeśli płatność się nie uda w ciągu 14 dni, abonament wygaśnie, a z nim dostęp do kursów objętych abonamentem (kursy kupione osobno, certyfikaty i postęp zostają).',
    ...stopka].filter(x => x !== '').join('\n') };
}
// Pobrane opłaty abonamentu. Osobny klucz, nie rekord konta: przy odnowieniu invoice.paid i customer.subscription.updated
// przychodzą razem, a KV nie ma transakcji, więc licznik w u: mógłby zginąć. Id faktury = powtórzone zdarzenie nie liczy się dwa razy.
async function zapiszOplate(env, subId, faktura, kwota, kiedy) {
  const o = await env.DOSTEP.get('op:' + subId, 'json') || {};
  if (o[faktura]) return;
  o[faktura] = { kiedy, kwota };
  await env.DOSTEP.put('op:' + subId, JSON.stringify(o));
}
// Zwrot opłaty abonamentu: zwrot = zwrócona kwota (także część), zwrocona: true tylko przy zwrocie całości. Nie odbiera dostępu.
async function odnotujZwrotOplaty(env, ch) {
  // Nowsze wersje API Stripe nie podają faktury w zdarzeniu: pytamy o płatność w naszej wersji API
  const faktura = ch.invoice !== undefined ? ch.invoice : (await stripe(env, 'GET', 'charges/' + ch.id)).invoice;
  const fv = faktura && (faktura.id || faktura);
  if (!fv) return; // zakup jednorazowy
  const inv = await stripe(env, 'GET', 'invoices/' + fv), s = inv.subscription, subId = s && (s.id || s);
  const o = subId && await env.DOSTEP.get('op:' + subId, 'json');
  const zwrot = { zwrot: ch.amount_refunded, ...(ch.amount_refunded >= ch.amount ? { zwrocona: true } : {}) };
  if (!o || !o[fv]) { // konto usunięte: zwrot dopisujemy do skróconego zapisu
    if (subId && inv.customer_email) await wArchiwum(env, normEmail(inv.customer_email), a => {
      const z = Object.values(a.zakupy).find(x => x.subskrypcja === subId && x.oplaty && x.oplaty[fv]);
      if (z) Object.assign(z.oplaty[fv], zwrot);
      return z;
    }, true);
    return;
  }
  o[fv] = { ...o[fv], ...zwrot };
  await env.DOSTEP.put('op:' + subId, JSON.stringify(o));
}
// Abonamenty konta, w których pierwszą opłatę obniżył kod: [{od, kod, regulamin, subskrypcja, oplaty: [{kiedy, kwota, zwrot?, zwrocona?}]}], też anulowane.
// Dla zasady certyfikatu (8 tygodni od zakupu i druga opłata, decyzja Piotra 15.12); samą blokadę robi certyfikaty.js.
export async function abonamentyZKodem(env, rek) {
  return Promise.all(Object.values(rek.zakupy || {}).filter(z => z.abonament && z.rabat).map(async z => ({ od: z.kiedy, kod: z.rabat, regulamin: z.regulamin || null, subskrypcja: z.subskrypcja || null,
    oplaty: z.subskrypcja ? Object.values(await env.DOSTEP.get('op:' + z.subskrypcja, 'json') || {}).sort((a, b) => a.kiedy - b.kiedy) : [] })));
}
async function zdarzenieFaktury(env, typ, inv) {
  // Nowsze wersje API Stripe (od 2025-03-31) podają subskrypcję w parent.subscription_details
  const sub = inv.subscription || (inv.parent && inv.parent.subscription_details || {}).subscription, subId = typeof sub === 'string' ? sub : sub && sub.id;
  if (!subId) return;
  // Pierwszą opłatę potwierdza e-mail o zawarciu umowy (przyznaj); tu tylko kolejne pobrania i nieudane próby
  if (typ === 'oplacona' && inv.billing_reason !== 'subscription_cycle') return;
  const email = await env.DOSTEP.get('sub:' + subId);
  if (!email) return;
  if (typ === 'oplacona') await zapiszOplate(env, subId, inv.id, inv.amount_paid, (inv.status_transitions && inv.status_transitions.paid_at) || teraz());
  const znacznik = `fv:${inv.id}:${typ}`;
  if (await env.DOSTEP.get(znacznik)) return; // Stripe może powtórzyć zdarzenie
  const rek = await wczytaj(env, email);
  // Język e-maila: z zakupu tej subskrypcji (zakup ze strony EN zapisuje jezyk: 'en'); abonament w euro zawsze po angielsku
  const jezyk = (Object.values(rek.zakupy || {}).find(z => z.subskrypcja === subId) || {}).jezyk === 'en' ? 'en' : 'pl';
  const nazwa = nazwaWJezyku(rek.abonament && produkt(rek.abonament.produkt) || { nazwa: 'House of EBM' }, jezyk) || 'House of EBM';
  const m = trescFaktury(env, typ, inv, nazwa, jezyk), klucz = await kluczResend(env);
  if (!klucz) console.log('e-mail abonamentu (brak klucza Resend):', m.subject);
  else await mail(env, klucz, email, m.subject, m.text);
  await env.DOSTEP.put(znacznik, '1', { expirationTtl: 90 * DZIEN });
}

async function zmianaAbonamentu(env, sub) {
  const email = await env.DOSTEP.get('sub:' + sub.id);
  if (!email) return; // subskrypcja spoza kursów albo jeszcze nieprzypisana (przypisze ją checkout.session.completed)
  const rek = await wczytaj(env, email);
  // Zdarzenie innej subskrypcji (np. koniec poprzedniego abonamentu) nie może zastąpić trwającego
  if (rek.abonament && rek.abonament.id !== sub.id && abonamentAktywny(rek.abonament)) return;
  // Zakres abonamentu: z rekordu (ten sam abonament) albo z metadanych subskrypcji w Stripe (subscription_data.metadata.produkt).
  // Gdy rekord zginął (KV bez transakcji), nie zgadujemy: bez produktu abonament nie daje żadnych kursów (kursyAbonamentu).
  const a = rek.abonament && rek.abonament.id === sub.id ? rek.abonament : {};
  const p = produkt(a.produkt || (sub.metadata && sub.metadata.produkt));
  const { koniec, ...bez } = a; // cofnięte anulowanie zdejmuje znacznik
  rek.abonament = { ...bez, id: sub.id, status: sub.status, do: koniecOkresu(sub), produkt: p ? p.id : null, kursy: p ? p.kursy || null : [], ...anulowanyNaKoniec(sub) };
  await zapisz(env, email, rek);
}

// ── Google Identity Services: weryfikacja tokenu ID (RS256, klucze Google)
let kluczeGoogle = null;
async function kluczGoogle(kid) {
  if (!kluczeGoogle || kluczeGoogle.wazne < Date.now() || !kluczeGoogle.k[kid]) {
    const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
    const { keys } = await r.json();
    kluczeGoogle = { wazne: Date.now() + 3600e3, k: Object.fromEntries(keys.map(k => [k.kid, k])) };
  }
  const jwk = kluczeGoogle.k[kid];
  return jwk && crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
}
export async function sprawdzGoogle(env, jwt, pobierzKlucz = kluczGoogle) {
  const [h, p, s] = String(jwt || '').split('.');
  if (!h || !p || !s || !env.GOOGLE_CLIENT_ID) return null;
  let naglowek, dane;
  try { naglowek = JSON.parse(new TextDecoder().decode(zB64u(h))); dane = JSON.parse(new TextDecoder().decode(zB64u(p))); } catch (e) { return null; }
  if (naglowek.alg !== 'RS256') return null;
  const k = await pobierzKlucz(naglowek.kid);
  if (!k || !(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, zB64u(s), enc.encode(`${h}.${p}`)))) return null;
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(dane.iss) || dane.aud !== env.GOOGLE_CLIENT_ID || !(dane.exp > teraz())) return null;
  if (dane.email_verified !== true && dane.email_verified !== 'true') return null;
  return normEmail(dane.email);
}

// ── e-mail z linkiem (Resend)
async function wyslijLink(env, email, link, jezyk) {
  const klucz = await kluczResend(env);
  if (!klucz) { console.log('link logowania (brak klucza Resend)'); return; }
  const [temat, wstep, przycisk, uwaga] = jezyk === 'en'
    ? ['Sign in to House of EBM courses', 'Click to sign in to House of EBM courses:', 'Sign in', 'The link works for 20 minutes. If you did not ask to sign in, ignore this message.']
    : ['Logowanie do kursów House of EBM', 'Kliknij, żeby się zalogować do kursów House of EBM:', 'Zaloguj się', 'Link działa przez 20 minut. Jeśli to nie Ty prosisz o logowanie, zignoruj tę wiadomość.'];
  await mail(env, klucz, email, temat, `${wstep}\n\n${link}\n\n${uwaga}\n\nHouse of EBM · info@houseofebm.com`,
    `<p>${wstep}</p><p><a href="${link}" style="display:inline-block;padding:10px 18px;background:#1B5996;color:#fff;text-decoration:none;border-radius:4px">${przycisk}</a></p><p style="color:#666;font-size:13px">${uwaga}</p><p style="color:#666;font-size:13px">House of EBM · info@houseofebm.com</p>`);
}

// ── płatna treść kursu dla zalogowanego z dostępem
async function podpisBunny(env, guid, wygasa) { return hex(await crypto.subtle.digest('SHA-256', enc.encode(env.BUNNY_TOKEN_KEY + guid + wygasa))); }
// Obrazki i załączniki płatnych lekcji: KV (plik:<klucz>) albo R2 (PLIKI), adres podpisany na 6 h: /api/plik/<slug>/img|pliki/<nazwa>?x=…&p=…
const podpisPliku = (env, klucz, x) => hmac(env.SEKRET, `plik:${klucz}:${x}`).then(b64u);
async function adresPliku(env, baza, klucz, x) { return `${baza}/api/plik/${klucz.split('/').map(encodeURIComponent).join('/')}?x=${x}&p=${await podpisPliku(env, klucz, x)}`; }

export async function trescKursu(env, slug, baza) {
  const t = TRESC[slug];
  if (!t) throw new Blad(404, 'brak_kursu');
  const wygasa = teraz() + 6 * 3600;
  const media = {}, lekcje = {};
  for (const [id, guid] of Object.entries(t.wideo || {}))
    media[id] = env.BUNNY_TOKEN_KEY ? { bunny: guid, token: await podpisBunny(env, guid, wygasa), expires: wygasa } : { bunny: guid };
  for (const [id, l] of Object.entries(t.lekcje)) {
    const x = { ...l };
    if (x.html) {
      const nazwy = [...new Set([...x.html.matchAll(/src="img\/([^"]+)"/g)].map(m => m[1]))];
      for (const n of nazwy) x.html = x.html.split(`src="img/${n}"`).join(`src="${await adresPliku(env, baza, `${slug}/img/${n}`, wygasa)}"`);
    }
    if (x.files) x.files = await Promise.all(x.files.map(async f => ({ ...f, url: await adresPliku(env, baza, `${slug}/pliki/${f.file}`, wygasa) })));
    // Quiz bez kluczy i wyjaśnień: odpowiedzi ocenia POST /api/quiz (certyfikaty.js), wyjaśnienia wracają po zaliczeniu
    if (x.quiz) x.quiz = x.quiz.map(({ why, choices, ...q }) => ({ ...q, choices: choices.map(({ ok, ...c }) => c) }));
    lekcje[id] = x;
  }
  return { slug, lekcje, media, wygasa };
}

async function wydajPlik(env, klucz, url) {
  const x = +url.searchParams.get('x'), p = url.searchParams.get('p') || '';
  if (!(x > teraz()) || !rowne(p, await podpisPliku(env, klucz, x))) throw new Blad(403, 'zly_podpis');
  // KV DOSTEP (klucz plik:<slug>/…; bez karty w Cloudflare) albo, jeśli podpięty, kubełek R2 PLIKI
  const r2 = env.PLIKI && await env.PLIKI.get(klucz);
  const cialo = r2 ? r2.body : await env.DOSTEP.get('plik:' + klucz, 'arrayBuffer');
  if (!cialo) throw new Blad(404, 'brak_pliku');
  const typ = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf' }[klucz.split('.').pop().toLowerCase()] || 'application/octet-stream';
  const nagl = { 'Content-Type': typ, 'Cache-Control': 'private, max-age=21600', 'X-Content-Type-Options': 'nosniff' };
  if (klucz.includes('/pliki/')) nagl['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(klucz.split('/').pop())}`;
  if (typ === 'image/svg+xml') nagl['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
  return new Response(cialo, { headers: nagl });
}

// Wersja sesji (sv:<email>, osobny klucz, zostaje po usunięciu konta): token niesie wersję z chwili logowania; wylogowanie wszędzie
// i usunięcie konta podbijają ją, więc wcześniejsze sesje przestają działać. Klucz wygasa dzień po ostatniej z nich (adres nie zostaje
// na zawsze). Wersją jest czas, nie licznik: po wygaśnięciu klucza kolejna i tak jest większa od każdej wydanej.
const wersjaSesji = async (env, email) => +(await env.DOSTEP.get('sv:' + email)) || 0;
async function uniewaznijSesje(env, email) { await env.DOSTEP.put('sv:' + email, String(Math.max(teraz(), (await wersjaSesji(env, email)) + 1)), { expirationTtl: SESJA_S + DZIEN }); }
async function zalogowany(env, req) {
  const m = /^Bearer (.+)$/.exec(req.headers.get('Authorization') || '');
  const d = m && await sprawdzToken(env, m[1], 'sesja');
  if (!d || (d.v || 0) < await wersjaSesji(env, d.e)) throw new Blad(401, 'niezalogowany');
  return d.e;
}
// Limit zapytań na adres IP (CF-Connecting-IP; w KV tylko skrót adresu, okno 1 h). Bez nagłówka (testy, wrangler dev) bez limitu.
// KV przyjmuje ok. 1 zapis na sekundę pod tym samym kluczem i nadmiar odrzuca błędem: licznik nie może wtedy przerwać zapytania klienta.
async function zapiszLicznik(env, k, ile) { try { await env.DOSTEP.put(k, String(ile), { expirationTtl: 3600 }); } catch (e) { console.error('licznik', e && e.message); } }
async function limitIP(env, req, nazwa, max) {
  const ip = req.headers.get('CF-Connecting-IP');
  if (!ip) return;
  const h = hex(await crypto.subtle.digest('SHA-256', enc.encode((env.SEKRET || '') + ip))).slice(0, 24);
  const k = `ip:${nazwa}:${h}`, ile = +(await env.DOSTEP.get(k)) || 0;
  if (ile >= max) throw new Blad(429, 'za_duzo');
  await zapiszLicznik(env, k, ile + 1);
}
// Każde logowanie zapisuje k:<email> (metadane: u = założone, o = ostatnie logowanie), żeby konto było widać w /admin/.
// Osobny klucz, nie u:<email> — logowanie nie może nadpisać zakupu zapisanego chwilę wcześniej. Błąd zapisu nie blokuje logowania.
async function sesja(env, email) {
  const rek = await wczytaj(env, email), t = teraz();
  try {
    const k = await env.DOSTEP.getWithMetadata('k:' + email);
    // Nowe konto: brak k: i żadnego śladu sprzed chwili (konta sprzed wprowadzenia k:). Kupującego zgłosił już e-mail o zakupie.
    const dawne = [rek.regulamin && rek.regulamin.data, ...Object.values(rek.zgody || {}).map(z => z && z.kiedy)].some(d => d && Date.parse(d) / 1000 < t - 300);
    const nowe = k.value === null && !k.metadata && !rek.konto && !dawne && !Object.keys(rek.zakupy).length;
    await env.DOSTEP.put('k:' + email, '', { metadata: { u: (k.metadata && k.metadata.u) || (rek.konto && rek.konto.utworzone) || t, o: t } });
    if (nowe) await powiadomOKoncie(env, email, rek, t);
  } catch (e) { console.error('konto', e && e.message); }
  return { sesja: await podpisz(env, { t: 'sesja', e: email, x: teraz() + SESJA_S, v: await wersjaSesji(env, email) }), ...podsumowanie(email, rek), ...rolaAdmina(env, email) };
}
const cialo = async req => { let b = null; try { b = await req.json(); } catch (e) { /* niżej */ } if (!b || typeof b !== 'object') throw new Blad(400, 'zly_json'); return b; };

// Zgody przy rejestracji/logowaniu: osobne, domyślnie niezaznaczone; zapisujemy tylko wyrażone (z datą i źródłem).
// Brak pola przy logowaniu niczego nie cofa; cofnięcie: /api/konto/zgody.
// Jedna zgoda (newsletter; obejmuje informacje handlowe, art. 398 PKE) z wersją tekstu zgody.
// Regulamin: wymagana akceptacja przy logowaniu i zakupie; zapisujemy wersję, datę i źródło (po zmianie Regulaminu prosimy ponownie).
const ZGODA_WERSJA = '2026-12-13';
export const wersjaRegulaminu = env => env.REGULAMIN_WERSJA || '2026-12-13';
const zgodyZ = z => z && z.newsletter === true ? { newsletter: true } : undefined;
function wymagajRegulaminu(env, b) { if (!b || b.regulamin !== wersjaRegulaminu(env)) throw new Blad(400, 'brak_regulaminu'); }
async function zapiszZgody(env, email, z, skad, regulamin) {
  if ((!z || !Object.keys(z).length) && !regulamin) return;
  const rek = await wczytaj(env, email), kiedy = new Date().toISOString();
  for (const [k, tak] of Object.entries(z || {})) if (!rek.zgody[k] || rek.zgody[k].tak !== tak) {
    // Poprzednie udzielenia i wycofania zostają w „historia” (Polityka 3.7); wpisy sprzed 12.2026 nie mają tego pola
    const { historia = [], ...byla } = rek.zgody[k] || {};
    rek.zgody[k] = { tak, kiedy, skad, wersja: ZGODA_WERSJA, ...(rek.zgody[k] ? { historia: [...historia, byla] } : {}) };
  }
  if (regulamin && (!rek.regulamin || rek.regulamin.wersja !== regulamin)) rek.regulamin = { wersja: regulamin, data: kiedy, zrodlo: skad };
  await zapisz(env, email, rek);
}

// ── skrócony zapis po usunięciu konta: arch:<email>:<znacznik> (Polityka 3.3 i 3.7). Nie daje dostępu: wczytaj(), maDostep() i panel
// go nie czytają. Odczyt dla właściciela: tools/archiwum.cjs. Kasuje się sam 31 grudnia roku usunięcia + ARCH_LAT (czas polski).
const ARCH_LAT = 6; // OKRES DO POTWIERDZENIA PRZEZ PRAWNIKA; ten sam w Polityce 3.3 i w oknie usuwania konta (src/app/09b-konto.js)
const rokPL = t => +new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Warsaw', year: 'numeric' }).format(new Date(t * 1000));
export const koniecArchiwum = usunieto => Date.UTC(rokPL(usunieto) + ARCH_LAT, 11, 31, 22, 59, 59) / 1000; // w grudniu w Polsce zawsze UTC+1
const zapiszArch = (env, klucz, a) => env.DOSTEP.put(klucz, JSON.stringify(a), { expiration: koniecArchiwum(a.usunieto) });
// Znacznik = czas pierwszego zapisanego zakupu albo zgody. Nie zmienia się przy ponowionym usuwaniu (jeden zapis), a u następnego
// konta na ten sam adres jest późniejszy, więc zapisu poprzedniego nie nadpisze. Zwraca klucz nowego zapisu (null = nie ma czego zapisać).
async function archiwizuj(env, email, rek) {
  const n = rek.zgody.newsletter, { historia = [], ...obecna } = n || {};
  const zgody = n ? [...historia, obecna].map(({ tak, kiedy, skad, wersja }) => ({ tak, kiedy, skad, wersja })) : [];
  const zakupy = Object.entries(rek.zakupy).filter(([id]) => !zakupTestowy(id));
  const czasy = [...zakupy.map(([, z]) => z.kiedy), ...zgody.map(z => Math.floor(Date.parse(z.kiedy) / 1000))].filter(Number.isFinite);
  if (!zakupy.length && !zgody.length) return null;
  const klucz = `arch:${email}:${czasy.length ? Math.min(...czasy) : 0}`, byl = await env.DOSTEP.get(klucz, 'json');
  const a = { email, usunieto: teraz(), regulamin: rek.regulamin ? { wersja: rek.regulamin.wersja, data: rek.regulamin.data } : null, zakupy: {}, newsletter: zgody };
  for (const [id, z] of zakupy) {
    const x = {};
    for (const p of ['produkt', 'nazwa', 'kwota', 'waluta', 'kiedy', 'zgoda14', 'zgodaUsluga', 'regulamin', 'rabat', 'rabatWarunki', 'zwrot', 'odstapiono', 'subskrypcja']) if (z[p] != null) x[p] = z[p];
    // Przerwane wcześniej usuwanie mogło już skasować op: — wtedy opłaty są w poprzednim zapisie
    const op = z.subskrypcja && (await env.DOSTEP.get('op:' + z.subskrypcja, 'json') || (byl && byl.zakupy[id] || {}).oplaty);
    if (op) x.oplaty = op;
    a.zakupy[id] = x;
  }
  await zapiszArch(env, klucz, a);
  return byl ? null : klucz;
}
// Pierwszy zapis adresu, dla którego f zwróci prawdę; z zapisem zmian, gdy f go poprawia
async function wArchiwum(env, email, f, zmiana) {
  const { keys } = await env.DOSTEP.list({ prefix: `arch:${email}:` });
  for (const { name } of keys) {
    const a = await env.DOSTEP.get(name, 'json');
    if (!a || !f(a)) continue;
    if (zmiana) await zapiszArch(env, name, a);
    return true;
  }
  return false;
}

// ── „Zgłoś uwagę” z kursów i SURGITOME, odpowiedzi SURGITOME-STUDY: e-mail na info@.
// Treści ani adresu nie zapisujemy w KV ani w logach (Polityka 3.8 ust. 4). Tematy bez zmian od czasów Web3Forms:
// po nich, po nadawcy i po nazwach pól rozpoznają wiadomości automaty właściciela czytające pocztę.
const ZRODLA_UWAG = { kursy: 'Kursy HoEBM', surgitome: 'SURGITOME', 'surgitome-study': 'SURGITOME-STUDY' };
const przytnij = (s, max) => s.trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, ''); // bez połowy emoji na końcu
const wiersz = (v, max) => przytnij(String(v == null ? '' : v).replace(/[\p{Cc}\u2028\u2029]+/gu, ' '), max);
const tekstUwagi = v => String(v == null ? '' : v).replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim();
// SURGITOME: pola „Nazwa : wartość” jak w Web3Forms. Pole „Uwaga” kończy wiersz KONIEC_UWAGI, a każdy dalszy wiersz treści
// zaczyna się od „| ”, więc treść nie może udawać końca uwagi ani kolejnych pól (automat szuka hasła w ostatnim wyrazie uwagi).
const KONIEC_UWAGI = '=== KONIEC UWAGI ===';
const MAKS_UWAGA_SURGITOME = 5000; // formularz: 4000 znaków + dopisane pole e-mail; dłuższa daje błąd, bo ucięcie zgubiłoby koniec
async function wyslijFormularz(env, temat, tekst, opcje) {
  const klucz = await kluczResend(env);
  // Nigdzie tego nie zapisujemy, więc bez wysyłki nie wolno odpowiedzieć „wysłana”
  if (!klucz) { console.error('formularz: brak klucza Resend'); throw new Blad(502, 'mail'); }
  await mail(env, klucz, 'info@houseofebm.com', temat, tekst, null, null, null, { cicho: true, ...opcje });
}
// Gmail skleja w jeden wątek wiadomości o tym samym temacie; niepowtarzalny nagłówek ma temu zapobiec (jedna uwaga = jeden wątek)
const osobnyWatek = () => ({ 'X-Entity-Ref-ID': crypto.randomUUID() });
async function przyjmijUwage(env, b) {
  const zr = Object.prototype.hasOwnProperty.call(ZRODLA_UWAG, b.zrodlo) && ZRODLA_UWAG[b.zrodlo];
  if (wiersz(b.pulapka, 10)) return; // bot: odpowiadamy jak po wysłaniu
  if (!zr) throw new Blad(400, 'zle_zrodlo');
  const pelna = tekstUwagi(b.tresc);
  if (!pelna) throw new Blad(400, 'brak_tresci');
  const email = wiersz(b.email, 200), gdzie = wiersz(b.gdzie, 200), urzadzenie = wiersz(b.urzadzenie, 100), jezyk = wiersz(b.jezyk, 10), url = wiersz(b.url, 500), czas = wiersz(b.czas, 40);
  let tekst;
  if (b.zrodlo === 'kursy') {
    tekst = [przytnij(pelna, 4000), '', '---', ...[['Kurs / lekcja', gdzie], ['E-mail', email], ['Urządzenie', urzadzenie], ['Język', jezyk],
      ['Adres strony', url], ['Czas (UTC)', czas]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`)].join('\n');
  } else {
    if (pelna.length > MAKS_UWAGA_SURGITOME) throw new Blad(413, 'za_dlugie');
    tekst = ['Uwaga : ' + pelna.replace(/\n/g, '\n| '), KONIEC_UWAGI, ...[['Zabieg / wariant / kadr', gdzie], ['Identyfikatory', wiersz(b.identyfikatory, 200)],
      ['Język', jezyk], ['Urządzenie', urzadzenie], ['Adres strony', url], ['Wersja STUDY', b.zrodlo === 'surgitome-study' ? wiersz(b.wersja, 60) : ''],
      ['Czas (UTC)', czas], ['E-mail', email]].filter(([, v]) => v).map(([k, v]) => `${k} : ${v}`)].join('\n');
  }
  await wyslijFormularz(env, `${zr} — uwaga${gdzie ? ': ' + gdzie : ''}`, tekst,
    { ...(okEmail(email) ? { odpowiedz: email } : {}), ...(b.zrodlo === 'kursy' ? {} : { naglowki: osobnyWatek() }) });
}
// Odpowiedzi ankiety ekspertów: temat dokładnie „SURGITOME-STUDY <kod>”, pola czytelne i pełny JSON w polu „data”, znak w znak
// (czyta je zapisz.mjs i tools/analiza_ankiety.py w surgitome-study). Najdłuższe możliwe odpowiedzi (42 komentarze po 2000 znaków
// i pytania otwarte po 4000) mają ok. 100 tys. znaków, prawdziwe ok. 10 tys.; ponad limit zwracamy błąd, nigdy nie ucinamy.
const POLA_ANKIETY = ['Kod', 'Dostęp', 'Rola', 'Ocenione pozycje', 'SUS', 'SUS 1–10', 'Wersja'];
const MAKS_ANKIETA = 500000;
async function przyjmijAnkiete(env, b) {
  const kod = String(b.kod || ''), { data } = b;
  if (!/^([A-HJ-NP-Z2-9]{6}|E-[0-9a-f]{12})$/.test(kod)) throw new Blad(400, 'zly_kod');
  if (typeof data !== 'string') throw new Blad(400, 'zle_dane');
  if (data.length > MAKS_ANKIETA) throw new Blad(413, 'za_dlugie');
  let p = null; try { p = JSON.parse(data); } catch (e) { /* niżej */ }
  // jeden wiersz (tak zapisuje JSON.stringify) z początkiem, po którym rozpoznają go oba narzędzia
  if (!p || p.study !== 'SURGITOME-STUDY' || p.code !== kod || !data.startsWith('{"study":"SURGITOME-STUDY"') || /[\r\n]/.test(data)) throw new Blad(400, 'zle_dane');
  const pola = b.pola && typeof b.pola === 'object' ? b.pola : {};
  await wyslijFormularz(env, 'SURGITOME-STUDY ' + kod, [...POLA_ANKIETY.map(n => `${n} : ${wiersz(Object.prototype.hasOwnProperty.call(pola, n) ? pola[n] : '', 200)}`), 'data : ' + data].join('\n'), { naglowki: osobnyWatek() });
}

// Pełny zwrot płatności (charge.refunded): zdejmuje dostęp i konsultacje z tego zakupu; częściowy zwrot niczego nie zmienia.
// Zakup znajdujemy po payment_intent (sesja Checkout). Abonamenty: zwrot nie anuluje abonamentu (to robi się w Stripe lub Portalu).
async function zwrotPlatnosci(env, ch) {
  if (!ch || !ch.payment_intent || !(ch.refunded || (ch.amount_refunded && ch.amount_refunded >= ch.amount))) return;
  const pi = typeof ch.payment_intent === 'string' ? ch.payment_intent : ch.payment_intent.id;
  const lista = await stripe(env, 'GET', 'checkout/sessions?limit=1&payment_intent=' + encodeURIComponent(pi));
  const sesja = lista && lista.data && lista.data[0];
  if (!sesja) return;
  // Zakup jest zapisany pod adresem z płatności (przyznaj), a ten może być inny niż konto, które otworzyło kasę
  const adresy = new Set([sesja.customer_details && sesja.customer_details.email, sesja.customer_email, sesja.metadata && sesja.metadata.konto].map(normEmail).filter(Boolean));
  let email, rek, z;
  for (email of adresy) {
    rek = await wczytaj(env, email); z = rek.zakupy[sesja.id];
    if (z) break;
  }
  // Konto usunięte: nie odtwarzamy go, zwrot dopisujemy do skróconego zapisu
  if (!z) for (const e of adresy) if (await wArchiwum(env, e, a => a.zakupy[sesja.id] && (a.zakupy[sesja.id].zwrot ||= teraz()), true)) return;
  if (!z || z.zwrot) return;
  const p = produkt(z.produkt) || {};
  z.zwrot = teraz();
  for (const [sl, k] of Object.entries(rek.kursy)) if (k && k.zrodlo === sesja.id) {
    // Ten sam kurs kupiony też inaczej (np. osobno i w Ścieżce): dostęp zostaje z tamtego zakupu
    const inny = Object.entries(rek.zakupy).find(([, x]) => { const q = !x.zwrot && produkt(x.produkt); return q && (q.rodzaj === 'kurs' ? q.klucz === sl : q.rodzaj === 'pakiet' && !q.dni && (q.kursy || []).includes(sl)); });
    if (inny) rek.kursy[sl] = { od: inny[1].kiedy, zrodlo: inny[0] }; else delete rek.kursy[sl];
  }
  // Pakiety: okres liczymy od nowa z zakupów, których nie zwrócono, tak samo jak przyznaj() (kolejny zaczyna się po poprzednim).
  // Samo odjęcie 365 dni przy zwrocie wcześniejszego Pakietu zabrałoby część okresu opłaconego w późniejszym.
  if (p.rodzaj === 'pakiet' && rek.wszystkie) {
    let w = null;
    for (const [id, x] of Object.entries(rek.zakupy).filter(([, y]) => !y.zwrot).sort(([, a], [, b]) => a.kiedy - b.kiedy)) {
      const q = produkt(x.produkt);
      if (!q || q.rodzaj !== 'pakiet' || (q.kursy && !q.dni) || (w && !w.do)) continue;
      w = { od: w ? w.od : x.kiedy, do: q.dni ? Math.max(x.kiedy, w ? w.do : 0) + q.dni * DZIEN : null, zrodlo: id };
    }
    rek.wszystkie = pakietAktywny(w) ? w : null;
  }
  if (rek.konsultacje && z.konsultacje && !z.odstapiono) rek.konsultacje.kupione = Math.max(rek.konsultacje.wykorzystane || 0, rek.konsultacje.kupione - z.konsultacje);
  await zapisz(env, email, rek);
  console.log('zwrot: dostęp zdjęty', sesja.id);
}

// ── trasy
async function obsluz(req, env) {
  const url = new URL(req.url), s = url.pathname, M = req.method;

  if (s === '/api/stripe/webhook' && M === 'POST') {
    const tekst = await req.text();
    if (!(await sprawdzPodpisStripe(env.STRIPE_WHSEC, tekst, req.headers.get('Stripe-Signature')))) return json({ blad: 'podpis' }, 400);
    const ev = JSON.parse(tekst), o = ev.data && ev.data.object;
    if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(ev.type)) {
      if (o.metadata && o.metadata.produkt) await przyznaj(env, o);
    } else if (/^customer\.subscription\.(created|updated|deleted|paused|resumed)$/.test(ev.type)) await zmianaAbonamentu(env, o);
    else if (ev.type === 'invoice.paid') await zdarzenieFaktury(env, 'oplacona', o);
    else if (ev.type === 'invoice.payment_failed') await zdarzenieFaktury(env, 'nieudana', o);
    else if (ev.type === 'charge.refunded') { await zwrotPlatnosci(env, o); await odnotujZwrotOplaty(env, o); }
    return json({ ok: true });
  }

  // Kasa: na produkcyjnym Workerze tylko przy jawnej fladze SPRZEDAZ = "wlaczona" (wrangler.toml, po akceptacji Regulaminu
  // przez prawnika) i kluczu sk_live, niezależnie od Origin i adresu powrotu. Testowa kasa (sk_test) wyłącznie w trybie DEV.
  const kasaZamknieta = env.DEV !== '1' && !(env.SPRZEDAZ === 'wlaczona' && /^sk_live_/.test(env.STRIPE_KEY || ''));

  if (s === '/api/produkty' && M === 'GET') {
    const lista = [], waluta = walutaDla(url.searchParams.get('jezyk'));
    for (const [rodzaj, z] of [['kurs', PRODUKTY.produkty], ['pakiet', PRODUKTY.pakiety], ['abonament', PRODUKTY.abonamenty], ['usluga', PRODUKTY.uslugi]])
      for (const klucz of Object.keys(z || {})) { const p = produkt(`${rodzaj}:${klucz}`, waluta); if (p) lista.push({ id: p.id, rodzaj, kurs: rodzaj === 'kurs' ? klucz : null, nazwa: p.nazwa, ...(p.nazwa_en ? { nazwa_en: p.nazwa_en } : {}), cena: p.cena, waluta: p.waluta, interwal: p.interwal || null, dni: p.dni || null, kursy: p.kursy || null, konsultacje: p.konsultacje || null }); }
    return json({ produkty: lista, waluta, google: env.GOOGLE_CLIENT_ID || null, regulamin: wersjaRegulaminu(env), sprzedaz: !kasaZamknieta });
  }

  if (s === '/api/zaloguj' && M === 'POST') {
    await limitIP(env, req, 'zaloguj', 30);
    const b = await cialo(req), email = normEmail(b.email), wroc = adresPowrotu(env, b.wroc);
    if (!okEmail(email)) throw new Blad(400, 'zly_email');
    wymagajRegulaminu(env, b);
    const lim = 'lim:' + email, ile = +(await env.DOSTEP.get(lim)) || 0;
    if (ile >= LINKOW_NA_GODZ) throw new Blad(429, 'za_duzo');
    await zapiszLicznik(env, lim, ile + 1);
    const t = await podpisz(env, { t: 'link', e: email, x: teraz() + LINK_S, n: crypto.randomUUID().slice(0, 8), z: zgodyZ(b.zgody), r: b.regulamin });
    const link = `${wroc}?zaloguj=${encodeURIComponent(t)}${b.hash && /^#\/[\w\-/]*$/.test(b.hash) ? b.hash : ''}`;
    await wyslijLink(env, email, link, b.jezyk);
    return json(env.DEV === '1' ? { ok: true, link } : { ok: true });
  }
  if (s === '/api/zaloguj/link' && M === 'POST') {
    const t = String((await cialo(req)).t || ''), d = await sprawdzToken(env, t, 'link');
    if (!d) throw new Blad(401, 'link_niewazny');
    // Link działa raz: zapamiętujemy podpis do końca ważności linku
    const uzyty = 'ul:' + t.split('.').pop();
    if (await env.DOSTEP.get(uzyty)) throw new Blad(401, 'link_niewazny');
    await env.DOSTEP.put(uzyty, '1', { expirationTtl: LINK_S + 120 });
    await zapiszZgody(env, d.e, d.z, 'link', d.r);
    return json(await sesja(env, d.e));
  }
  if (s === '/api/zaloguj/google' && M === 'POST') {
    await limitIP(env, req, 'google', 30);
    const b = await cialo(req);
    wymagajRegulaminu(env, b);
    const email = await sprawdzGoogle(env, b.credential);
    if (!email) throw new Blad(401, 'google');
    await zapiszZgody(env, email, zgodyZ(b.zgody), 'google', b.regulamin);
    return json(await sesja(env, email));
  }
  if (s === '/api/konto/zgody' && M === 'POST') {
    // Zmiana zgody z okna konta: wartość jawnie (cofnięcie zgody tak samo łatwe jak jej wyrażenie)
    const email = await zalogowany(env, req), b = await cialo(req);
    const z = {};
    if (typeof b.newsletter === 'boolean') z.newsletter = b.newsletter;
    await zapiszZgody(env, email, z, 'konto');
    return json(podsumowanie(email, await wczytaj(env, email)));
  }
  if (s === '/api/ja' && M === 'GET') {
    const email = await zalogowany(env, req);
    return json({ ...podsumowanie(email, await wczytaj(env, email)), ...rolaAdmina(env, email) });
  }

  if (s === '/api/kup' && M === 'POST') {
    await limitIP(env, req, 'kup', 30);
    const b = await cialo(req), p = produkt(b.produkt, walutaDla(jezykKasy(b.jezyk))), wroc = adresPowrotu(env, b.wroc);
    if (kasaZamknieta) throw new Blad(503, 'sprzedaz_wkrotce');
    if (!p) throw new Blad(400, 'zly_produkt');
    wymagajRegulaminu(env, b);
    // Treść cyfrowa dostępna od razu: kupujący musi wyraźnie zażądać dostępu przed upływem 14 dni (pole na stronie przed kasą).
    // Sama usługa (konsultacje) to nie treść cyfrowa: osobne, dobrowolne pole zgodaUsluga (żądanie usługi przed upływem 14 dni).
    const usluga = p.rodzaj === 'usluga';
    if (!usluga && b.zgoda14 !== true) throw new Blad(400, 'brak_zgody_14');
    const zgUsl = usluga && b.zgodaUsluga === true ? new Date().toISOString() : null;
    // Kod −100% na kurs albo pakiet: dostęp od razu, bez kasy Stripe (decyzja 14.12). Tylko dla zalogowanego,
    // raz na konto i produkt (id zakupu z kodu i produktu); limit i termin kodu pilnuje sprawdzKod, użycie liczy przyznaj().
    if (b.kod && p.rodzaj !== 'abonament') {
      const { r, cena } = await sprawdzKod(env, b.kod, p, Blad, (PRODUKTY.historiaCenEur || {})[p.id]);
      if (cena === 0) {
        let konto;
        try { konto = await zalogowany(env, req); } catch (e) { throw new Blad(401, 'kod_wymaga_logowania'); }
        const wynik = await przyznaj(env, { id: `rabat_${r.kod}_${p.id.replace(':', '_')}`, status: 'complete', payment_status: 'no_payment_required',
          customer_details: { email: konto }, amount_total: 0, currency: p.waluta,
          metadata: { produkt: p.id, konto, regulamin: b.regulamin, rabat: r.kod, zgoda_14dni: new Date().toISOString() } });
        if (!wynik.nowy) throw new Blad(409, 'kod_uzyty');
        return json({ ok: true, przyznano: true, ...podsumowanie(konto, await wczytaj(env, konto)) });
      }
    }
    let email = null;
    try { email = await zalogowany(env, req); } catch (e) { /* zakup bez logowania: e-mail poda w Stripe */ }
    const powrot = b.hash && /^#\/[\w\-/]*$/.test(b.hash) ? b.hash : '#/';
    const abon = p.rodzaj === 'abonament', jezyk = jezykKasy(b.jezyk), en = jezyk === 'en';
    const cena = { currency: p.waluta, unit_amount: p.cena, product_data: { name: nazwaWJezyku(p, jezyk) }, ...(abon ? { recurring: { interval: p.interwal } } : {}) };
    const dane = {
      mode: abon ? 'subscription' : 'payment',
      line_items: { 0: { price_data: cena, quantity: 1 } },
      success_url: `${wroc}?kupiono={CHECKOUT_SESSION_ID}${powrot}`,
      cancel_url: `${wroc}${powrot}`,
      metadata: { produkt: p.id, regulamin: b.regulamin, ...(email ? { konto: email } : {}), ...(usluga ? {} : { zgoda_14dni: new Date().toISOString() }), ...(zgUsl ? { zgoda_usluga: zgUsl } : {}), ...(en ? { jezyk: 'en' } : {}) },
      // Tekst przy przycisku „Zapłać”; po angielsku dosłownie z zgody-en.md (PRAWNE, 16.12)
      // Pełny tekst EN: raporty/ITERACJE-2026-12-16/runda-2/PRAWNE-teksty.md pkt 3
      custom_text: { submit: { message: en
        ? 'By clicking “Pay”, you place an order with an obligation to pay.'
          + (usluga ? ' We will arrange the consultation date by e-mail.' : ' Access to the course starts immediately after payment, as you requested on our page. Your right of withdrawal expires when access starts.')
          + (!usluga && p.konsultacje ? ` With the Package we add ${p.konsultacje} h of consultation free of charge; we will arrange the date by e-mail.` : '')
          + (abon ? ` The Subscription renews automatically every ${p.interwal === 'year' ? 'year' : 'month'}; you can cancel it at any time in your Account, effective at the end of the paid period.` : '')
        : 'Klikając „Zapłać”, składasz zamówienie z obowiązkiem zapłaty.'
          + (usluga ? ' Termin konsultacji ustalimy e-mailem.' : ' Dostęp do kursu zaczyna się od razu po zapłacie, zgodnie z Twoim żądaniem złożonym na stronie. Prawo odstąpienia od umowy wygasa z chwilą rozpoczęcia dostępu.')
          + (!usluga && p.konsultacje ? ` W Pakiecie bezpłatnie dodajemy ${p.konsultacje} h konsultacji; termin ustalimy e-mailem.` : '')
          + (abon ? ` Abonament odnawia się automatycznie co ${OKRES_TXT[p.interwal] || p.interwal}; anulujesz go w każdej chwili w Koncie, ze skutkiem na koniec opłaconego okresu.` : '') } },
      locale: jezyk,
      billing_address_collection: 'auto',
      tax_id_collection: { enabled: 'true' },
      // Abonament tylko kartą (metoda płatności cyklicznej); jednorazowo: metody z ustawień Stripe (BLIK, karta, portfele)
      ...(abon ? { subscription_data: { metadata: { produkt: p.id } }, payment_method_types: { 0: 'card' } } : { customer_creation: 'always' }),  // bez faktur Stripe: fakturę wystawia księgowa na żądanie (Regulamin § 10)
      ...(email ? { customer_email: email } : {}),
      // Kasa w euro: bez Adaptive Pricing (Stripe nie przelicza euro na walutę kupującego), niezależnie od ustawienia w panelu.
      // Włączysz je w produkty.json: "adaptivePricingEur": true. Kasa w złotych: ustawienie z panelu Stripe.
      ...(p.waluta === 'eur' && PRODUKTY.adaptivePricingEur !== true ? { adaptive_pricing: { enabled: 'false' } } : {}),
    };
    // Kod rabatowy (zakładany w /admin/): kupon Stripe na tę sesję; bez kodu pełna cena
    if (b.kod) await rabatWKasie(env, b.kod, p, dane, Blad, (PRODUKTY.historiaCenEur || {})[p.id]);
    if (b.kod && abon) { await wymagajRabatuAbonamentu(env, email); await zamknijKaseAbonamentu(env, email); }
    // Klient z wcześniejszego zakupu w tej samej walucie (klient / klientEur): ta sama karta i dane, jeden portal
    const klient = email ? (await wczytaj(env, email))[p.waluta === 'eur' ? 'klientEur' : 'klient'] || null : null;
    if (klient) { delete dane.customer_email; delete dane.customer_creation; dane.customer = klient; dane.customer_update = { name: 'auto', address: 'auto' };
      // Paragon idzie w języku zapisanym u klienta Stripe: ustawiamy go przed kasą (błąd nie blokuje zakupu)
      try { await stripe(env, 'POST', `customers/${klient}`, { preferred_locales: { 0: jezyk } }); } catch (e) { console.error('preferred_locales', e.message); } }
    const ses = await stripe(env, 'POST', 'checkout/sessions', dane);
    if (b.kod && abon) await env.DOSTEP.put('ab:' + email, ses.id, { expirationTtl: 25 * 3600 });
    return json({ url: ses.url });
  }
  if (s === '/api/kupiono' && M === 'POST') {
    const id = String((await cialo(req)).s || '');
    if (!/^cs_(test|live)_\w+$/.test(id)) throw new Blad(400, 'zla_sesja');
    const ses = await stripe(env, 'GET', `checkout/sessions/${id}?expand[]=subscription`);
    const { email, przyznano, usuniete } = await przyznaj(env, ses);
    if (usuniete) throw new Blad(410, 'konto_usuniete');
    if (!przyznano) throw new Blad(402, 'nieoplacone');
    // Sesja Checkout jest jednorazowym dowodem zakupu: loguje tylko świeżo zakończony zakup (24 h)
    if (ses.created && teraz() - ses.created > DZIEN) throw new Blad(401, 'stara_sesja');
    // Sesję wydajemy tylko, gdy kasę otworzył zalogowany użytkownik i zapłacił na ten sam adres. E-mail wpisany w Stripe
    // niczego nie dowodzi (każdy może wpisać cudzy), więc przy zakupie bez logowania wysyłamy link logowania na ten adres.
    const md = ses.metadata || {};
    if (md.konto && normEmail(md.konto) === email) return json(await sesja(env, email));
    if (!(await env.DOSTEP.get('kl:' + id))) {
      await env.DOSTEP.put('kl:' + id, '1', { expirationTtl: 2 * DZIEN });
      let wroc = null;
      try { const u = new URL(ses.success_url || ''); wroc = adresPowrotu(env, u.origin + u.pathname); } catch (e) { wroc = null; }
      if (wroc) {
        const t = await podpisz(env, { t: 'link', e: email, x: teraz() + LINK_S, n: crypto.randomUUID().slice(0, 8), r: md.regulamin || undefined });
        try { await wyslijLink(env, email, `${wroc}?zaloguj=${encodeURIComponent(t)}`, md.jezyk); } catch (e) { console.error('link po zakupie', e.message); }
      }
    }
    return json({ ok: true, zaloguj: true });
  }
  if (s === '/api/konto/portal' && M === 'POST') {
    const email = await zalogowany(env, req), b = await cialo(req), wroc = adresPowrotu(env, b.wroc);
    const rek = await wczytaj(env, email);
    // Portal klienta w walucie strony (EN → klient w EUR, jeśli jest), inaczej ten, który jest
    const eur = walutaDla(jezykKasy(b.jezyk)) === 'eur', klient = (eur ? rek.klientEur || rek.klient : rek.klient || rek.klientEur);
    if (!klient) throw new Blad(404, 'brak_klienta');
    const p = await stripe(env, 'POST', 'billing_portal/sessions', { customer: klient, return_url: wroc, locale: jezykKasy(b.jezyk) });
    return json({ url: p.url });
  }

  if (s === '/api/konto/odstap' && M === 'POST') {
    // Odstąpienie od umowy z Konta (dyrektywa 2023/2673): konsultacje kupione mniej niż 14 dni temu, bez odbytych spotkań.
    // Zwrot pieniędzy robi właściciel w Stripe (dostaje e-mail z numerem zakupu); kupujący dostaje potwierdzenie.
    const email = await zalogowany(env, req), b = await cialo(req);
    if (b.potwierdz !== true) throw new Blad(400, 'brak_potwierdzenia');
    const rek = await wczytaj(env, email), id = String(b.zakup || '');
    if (!doOdstapienia(rek).some(x => x.id === id)) throw new Blad(400, 'nie_mozna_odstapic');
    const z = rek.zakupy[id];
    z.odstapiono = teraz();
    rek.konsultacje.kupione -= z.konsultacje;
    await zapisz(env, email, rek);
    try { await potwierdzenieOdstapienia(env, email, id, z); } catch (e) { console.error('odstąpienie', e.message); }
    return json(podsumowanie(email, rek));
  }
  if (s === '/api/wyloguj' && M === 'POST') {
    // Wylogowanie na wszystkich urządzeniach: podbicie wersji sesji
    await uniewaznijSesje(env, await zalogowany(env, req));
    return json({ ok: true });
  }
  if (s === '/api/konto/usun' && M === 'POST') {
    // Usunięcie konta: skrócony zapis (arch:), anulowanie abonamentu w Stripe (bez dalszych opłat), potem dane dostępu
    const email = await zalogowany(env, req);
    if ((await cialo(req)).potwierdz !== true) throw new Blad(400, 'brak_potwierdzenia');
    const rek = await wczytaj(env, email), a = rek.abonament;
    // Rekord pamięta jeden abonament, a konto mogło kupić kolejny przy trwającym: bierzemy też te z zakupów. O stan zawsze pytamy
    // Stripe: zapis może być nieaktualny, a ponowione usuwanie nie może utknąć na abonamencie anulowanym za pierwszym razem.
    const anuluj = async id => {
      let st; try { st = await stripe(env, 'GET', 'subscriptions/' + id); } catch (e) { if (e.stripe === 404) return; throw e; } // 404: np. stary zakup testowy
      if (!['canceled', 'incomplete_expired'].includes(st.status)) await stripe(env, 'DELETE', 'subscriptions/' + id);
    };
    const suby = [...new Set([a && a.id, ...Object.values(rek.zakupy).map(z => z.subskrypcja)])].filter(Boolean);
    // Najpierw skrócony zapis zakupów i zgód: gdy się nie uda, niczego nie anulujemy ani nie kasujemy. Gdy nie odpowie Stripe,
    // konto zostaje, więc nowy zapis wycofujemy (przy ponowieniu powstanie od nowa pod tym samym kluczem).
    const arch = await archiwizuj(env, email, rek);
    try { for (const id of suby) await anuluj(id); }
    catch (e) { if (arch) try { await env.DOSTEP.delete(arch); } catch (e2) { console.error('arch', e2 && e2.message); } throw e; }
    for (const id of suby) { await env.DOSTEP.delete('sub:' + id); await env.DOSTEP.delete('op:' + id); }
    await usunDaneKursanta(env, email); // postęp nauki; wydane certyfikaty zostają (Polityka 3.4)
    await usunRecenzje(env, email);
    for (const k of ['u:', 'k:', 'g:', 'ab:']) await env.DOSTEP.delete(k + email);
    await uniewaznijSesje(env, email);
    return json({ ok: true });
  }

  if (s === '/api/uwagi' && M === 'POST') {
    await limitIP(env, req, 'uwagi', 60); // 22.12.2026 z jednego miejsca przyszło 12 uwag w pół godziny
    await przyjmijUwage(env, await cialo(req));
    return json({ ok: true });
  }
  if (s === '/api/ankieta' && M === 'POST') {
    await limitIP(env, req, 'ankieta', 60);
    await przyjmijAnkiete(env, await cialo(req));
    return json({ ok: true });
  }

  const mt = /^\/api\/tresc\/([a-z0-9-]+)$/.exec(s);
  if (mt && M === 'GET') {
    const email = await zalogowany(env, req);
    if (!admini(env).includes(email) && !maDostep(await wczytaj(env, email), mt[1])) throw new Blad(403, 'brak_dostepu');
    return json(await trescKursu(env, mt[1], url.origin));
  }
  const rab = await obsluzRabaty(req, env, s, M, { Blad, json, cialo, zalogowany, produkt, walutaDla, stripe, limitIP, wymagajRabatuAbonamentu, admini, historiaCen: (id, waluta) => (PRODUKTY[waluta === 'eur' ? 'historiaCenEur' : 'historiaCen'] || {})[id] || null });
  if (rab) return rab;
  // przed admin.js, który kończy każde inne /api/admin/* błędem 404
  const rec = await obsluzRecenzje(req, env, s, M, { Blad, json, cialo, zalogowany, wczytaj, maDostep, limitIP, admini,
    wyslij: async (e, do_, temat, tekst) => { const k = await kluczResend(e); if (!k) { console.log('recenzja (brak klucza Resend):', temat); return; } await mail(e, k, do_, temat, tekst); } });
  if (rec) return rec;
  const ed = await obsluzEdytor(req, env, s, M, { Blad, json, cialo, zalogowany, admini, adresPliku, podpisBunny }, url.origin);
  if (ed) return ed;
  const adm = await obsluzAdmin(req, env, s, M, { Blad, json, cialo, zalogowany, wczytaj, maDostep, kursBazowy, platne, zLogowaniem, pakietAktywny, abonamentDaje, skrot });
  if (adm) return adm;
  const cert = await obsluzCertyfikaty(req, env, s, M, { Blad, json, cialo, zalogowany, wczytaj, zapisz, maDostep, platne, platnyDostep, abonamentyZKodem, limitIP,
    adresWeryfikacji: (e, nr) => `${e.ADRES_CERTYFIKATU || 'https://houseofebm.com/certyfikat/'}?nr=${nr}`,
    wyslij: async (e, do_, temat, tekst) => { const k = await kluczResend(e); if (!k) { console.log('certyfikat (brak klucza Resend):', temat); return; } await mail(e, k, do_, temat, tekst); } });
  if (cert) return cert;
  const mp = /^\/api\/plik\/([a-z0-9-]+\/(?:img|pliki)\/[^/]+)$/.exec(s);
  if (mp && M === 'GET') return wydajPlik(env, decodeURIComponent(mp[1]), url);
  throw new Blad(404, 'brak');
}

// Nagłówki bezpieczeństwa każdej odpowiedzi (HTTPS na stałe, bez zgadywania typu, bez adresu strony w Referer)
const BEZPIECZNE = { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' };

export default {
  async fetch(req, env) {
    const c = { ...cors(env, req), ...BEZPIECZNE };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: c });
    try {
      let r = await obsluz(req, env);
      try { for (const [k, v] of Object.entries(c)) r.headers.set(k, v); }
      catch (e) { r = new Response(r.body, r); for (const [k, v] of Object.entries(c)) r.headers.set(k, v); } // odpowiedź z niezmiennymi nagłówkami
      return r;
    } catch (e) {
      if (!(e instanceof Blad)) console.error(e);
      return json({ blad: e instanceof Blad ? e.kod : 'serwer' }, e instanceof Blad ? e.status : 500, c);
    }
  },
};
