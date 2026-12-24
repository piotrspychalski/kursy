// Kursy House of EBM — kody rabatowe. (c) 2026 Piotr Spychalski · kod: MIT
// Kody zakłada właściciel w /admin/ (zakładka „Kody rabatowe”); klient wpisuje kod na stronie przed kasą.
//   POST /api/rabat {kod, produkt}               → podgląd ceny po rabacie (publiczne, limit na IP)
//   GET  /api/admin/rabaty                       → lista kodów
//   POST /api/admin/rabaty {kod, typ, wartosc, produkty, do?, limit?, czas, miesiace?} → nowy kod (+ kupon w Stripe)
//   POST /api/admin/rabaty/edytuj {kod, …jak wyżej} → zmiana warunków; licznik użyć zostaje (wyłączony kod włącza się ponownie)
//   POST /api/admin/rabaty/wylacz {kod}          → kod przestaje działać (kupon w Stripe usunięty)
// KV: r:<KOD> = {kod, typ: "procent"|"kwota", wartosc (procent 1–100 albo grosze), produkty: [id] ([] = wszystkie oprócz konsultacji),
//     do (unix, koniec dnia) | null, limit | null, uzyte, aktywny, czas: "once"|"repeating"|"forever", miesiace, publiczny, kupon,
//     utworzono, przez, historia: [{kiedy, kto, przed: poprzednie warunki}], wylaczono?, wyczerpano?}
// Rabat liczy Stripe z kuponu (discounts w Checkout). Worker sprawdza kod, zanim otworzy kasę: produkt, termin, limit.
// „czas” ma znaczenie tylko przy abonamencie: raz (pierwsza opłata), przez N miesięcy albo na zawsze.
// Użycie liczy przyznaj() w index.js (jeden raz na sesję Checkout, po zapłacie).
import { najnizszaCena, polnocPL } from './najnizsza.js';

const teraz = () => Math.floor(Date.now() / 1000);
const normKod = k => String(k || '').trim().toUpperCase();
const okKod = k => /^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(k);
// Stripe: najmniejsza płatność to 2,00 zł i 0,50 € (docs.stripe.com/currencies)
const MIN = { pln: 200, eur: 50 };
const minimum = p => MIN[p.waluta === 'eur' ? 'eur' : 'pln'];
// Kwoty w walucie produktu: „99 zł” / „PLN 99”, a w euro „€29” (format z ceny-euro.md)
const kwotaPL = (g, w) => w === 'eur' ? `${(g / 100).toLocaleString('pl-PL', { minimumFractionDigits: g % 100 ? 2 : 0 })} €` : `${(g / 100).toLocaleString('pl-PL', { minimumFractionDigits: g % 100 ? 2 : 0 })} zł`;
const kwotaEN = (g, w) => `${w === 'eur' ? '€' : 'PLN '}${(g / 100).toFixed(g % 100 ? 2 : 0)}`;
// Pierwszy rabat na cenę w euro najwcześniej 30 dni po starcie sprzedaży w EUR (PRAWNE, 24.12): wcześniej nie ma ceny odniesienia
const DNI_DO_RABATU_EUR = 30;

export function cenaPoRabacie(r, cena) {
  const zjazd = r.typ === 'procent' ? Math.round(cena * r.wartosc / 100) : r.wartosc;
  return Math.max(0, cena - zjazd);
}
// Kod obejmuje produkt? Kodów nie stosujemy do konsultacji (Regulamin § 10 ust. 8); pusta lista = wszystkie oprócz konsultacji
const obejmuje = (r, p) => p.rodzaj !== 'usluga' && (!r.produkty.length || r.produkty.includes(p.id));

// Opis dla panelu (p = null) albo dla klienta przy konkretnym produkcie: przy abonamencie zawsze mówi, ile opłat obejmuje rabat
// najnizsza (grosze) niższa od ceny regularnej: bez „−20%”, bo wielkość obniżki trzeba odnosić do najniższej ceny z 30 dni (UOKiK, VI.1)
function opisRabatu(r, p = null, najnizsza = null) {
  const bezWartosci = !!p && najnizsza !== null && najnizsza < p.cena;
  if (bezWartosci && p.rodzaj !== 'abonament') return `cena regularna ${kwotaPL(p.cena, p.waluta)}`;
  const ile = bezWartosci ? 'cena z kodem' : r.typ === 'procent' ? `−${r.wartosc}%` : `−${kwotaPL(r.wartosc, 'pln')}`;
  if (p && p.rodzaj !== 'abonament') return ile;
  const czas = r.czas === 'forever' ? 'przy każdej opłacie abonamentu' : r.czas === 'repeating' ? `przez pierwsze ${r.miesiace} mies. abonamentu` : 'tylko przy pierwszej opłacie abonamentu';
  if (p) return `${ile} ${czas}${r.czas === 'forever' ? '' : `, potem pełna cena ${kwotaPL(p.cena, p.waluta)}`}`;
  return `${ile}${r.produkty.length && !r.produkty.some(id => id.startsWith('abonament:')) ? '' : ` (${czas})`}`;
}

// Kod ważny dla produktu p? Zwraca {r, cena} albo rzuca Blad z kodem błędu dla strony.
// historiaEur: historia cen produktu w EUR (tylko dla ceny w euro; bez niej kod nie działa)
export async function sprawdzKod(env, kod, p, Blad, historiaEur = null) {
  const k = normKod(kod);
  const r = okKod(k) ? await env.DOSTEP.get('r:' + k, 'json') : null;
  if (!r || !r.aktywny) throw new Blad(400, 'kod_nieznany');
  if (r.do && r.do < teraz()) throw new Blad(400, 'kod_wygasl');
  if (r.limit && r.uzyte >= r.limit) throw new Blad(400, 'kod_wyczerpany');
  if (!obejmuje(r, p)) throw new Blad(400, 'kod_nie_dotyczy');
  // Cena w euro: kody kwotowe są tylko w złotych (kupon Stripe ma jedną walutę); procentowe dopiero 30 dni po starcie EUR
  if (p.waluta === 'eur') {
    if (r.typ === 'kwota') throw new Blad(400, 'kod_tylko_pln');
    const start = historiaEur && historiaEur.length ? Math.min(...historiaEur.map(x => Date.parse(x.od) / 1000)) : Infinity;
    if (!(teraz() >= start + DNI_DO_RABATU_EUR * 86400)) throw new Blad(400, 'kod_eur_jeszcze_nie');
  }
  const cena = cenaPoRabacie(r, p.cena);
  // Płatność w Stripe to co najmniej 2 zł (0,50 €). Cena 0 zł: kurs i pakiet — dostęp bez kasy (index.js, /api/kup, tylko zalogowany);
  // abonament — pierwsza opłata 0 zł, kartę klient podaje w Stripe.
  if (cena > 0 && cena < minimum(p)) throw new Blad(400, 'kod_ponizej_minimum');
  return { r, cena };
}

// Abonament z kodem: cena z kodem, cena po nim i odnawianie. To samo widzi klient przy polu kodu, w kasie i w e-mailu (PRAWNE, 15.12)
export function warunkiAbonamentu(r, p, cena) {
  const rok = p.interwal === 'year', n = r.miesiace;
  const pl = r.czas === 'forever' ? `${kwotaPL(cena, p.waluta)} ${rok ? 'rocznie' : 'miesięcznie'}`
    : `${kwotaPL(cena, p.waluta)} ${r.czas === 'repeating' ? `${rok ? 'rocznie' : 'miesięcznie'} przez pierwsze ${n} mies.` : rok ? 'za pierwszy rok' : 'za pierwszy miesiąc'}, potem ${kwotaPL(p.cena, p.waluta)} ${rok ? 'rocznie' : 'miesięcznie'}`;
  const en = r.czas === 'forever' ? `${kwotaEN(cena, p.waluta)} per ${rok ? 'year' : 'month'}`
    : `${kwotaEN(cena, p.waluta)} ${r.czas === 'repeating' ? `per ${rok ? 'year' : 'month'} for the first ${n} months` : `for the first ${rok ? 'year' : 'month'}`}, then ${kwotaEN(p.cena, p.waluta)} per ${rok ? 'year' : 'month'}`;
  return { pl: `${pl}. Abonament odnawia się automatycznie, dopóki go nie anulujesz. Możesz to zrobić w każdej chwili.`, en: `${en}. The Subscription renews automatically until you cancel it. You can cancel at any time.` };
}
// Brzmienie: PRAWNE, 15.12. Wyjątek „zwrot z przyczyny po naszej stronie” dopisać dopiero, gdy zatwierdzi go Piotr i da się przywrócić rabat
export const ZASADY_KODU_ABONAMENTU = {
  pl: 'Rabat na Abonament: po zalogowaniu na Konto, raz na Konto (niezależnie od kodu), nie przy trwającym Abonamencie. Anulowanie Abonamentu ani zwrot opłaty nie przywraca rabatu. Certyfikaty przy Abonamencie z tym kodem: po 8 tygodniach od zakupu i po opłacie za drugi miesiąc.',
  en: 'Subscription discount: you must be signed in to your Account; one discount per Account, whichever code you use; not available while you have an active Subscription. Cancelling the Subscription or receiving a refund does not restore the discount. Certificates for a Subscription bought with this code: 8 weeks after purchase and after the payment for the second month.' };

// Checkout: kupon zamiast pola „Kod promocyjny” Stripe (kody zakłada się tylko w /admin/)
export async function rabatWKasie(env, kod, p, dane, Blad, historiaEur = null) {
  const { r, cena } = await sprawdzKod(env, kod, p, Blad, historiaEur);
  if (cena === 0 && p.rodzaj !== 'abonament') throw new Blad(400, 'kod_bez_kasy'); // obsługuje /api/kup przed kasą
  dane.discounts = { 0: { coupon: r.kupon } };
  dane.metadata = { ...dane.metadata, rabat: r.kod };
  if (p.rodzaj === 'abonament') {
    const j = dane.locale === 'en' ? 'en' : 'pl', warunki = warunkiAbonamentu(r, p, cena)[j];
    dane.custom_text.submit.message += ` ${j === 'en' ? 'With code' : 'Z kodem'} ${r.kod}: ${warunki} ${ZASADY_KODU_ABONAMENTU[j]}`;
    dane.metadata.rabat_warunki = warunki; // e-mail powtarza to, co było w kasie, nawet gdy kod się potem zmieni
    dane.subscription_data = { ...dane.subscription_data, metadata: { ...((dane.subscription_data || {}).metadata || {}), rabat: r.kod } };
  }
}

// Po zapłacie (przyznaj): +1 użycie. Wywoływane raz na sesję, bo przyznaj() kończy wcześniej przy powtórce.
// KV odrzuca drugi zapis tego samego klucza w ciągu sekundy (dwa zakupy tym samym kodem naraz): ponawiamy raz, a potem
// tylko zapisujemy w logach, bo licznik nie może zablokować opłaconego dostępu.
export async function odnotujRabat(env, kod) {
  const k = 'r:' + normKod(kod);
  for (let proba = 1; proba <= 2; proba++) {
    try {
      const r = await env.DOSTEP.get(k, 'json');
      if (!r) return;
      r.uzyte = (r.uzyte || 0) + 1;
      if (r.limit && r.uzyte >= r.limit && !r.wyczerpano) r.wyczerpano = teraz(); // koniec oferty w historii cen (najnizsza.js)
      return await env.DOSTEP.put(k, JSON.stringify(r));
    } catch (e) {
      console.error('licznik kodu', k, proba, e && e.message);
      if (proba === 1) await new Promise(ok => setTimeout(ok, 1100));
    }
  }
}

function nowyKod(b, produktyOk, Blad) {
  const kod = normKod(b.kod);
  if (!okKod(kod)) throw new Blad(400, 'zly_kod');
  const typ = b.typ === 'kwota' ? 'kwota' : b.typ === 'procent' ? 'procent' : null;
  if (!typ) throw new Blad(400, 'zly_typ');
  const wartosc = typ === 'procent' ? +b.wartosc : Math.round(+b.wartosc * 100); // kwota w złotych → grosze
  // Liczby całkowite bez zaokrąglania: 99,6% nie może zamienić się w 100%, czyli w darmowy dostęp
  if (!Number.isInteger(wartosc) || wartosc < 1 || (typ === 'procent' && wartosc > 100)) throw new Blad(400, 'zla_wartosc');
  const produkty = [...new Set(Array.isArray(b.produkty) ? b.produkty.map(String) : [])];
  if (produkty.some(id => !produktyOk(id))) throw new Blad(400, 'zly_produkt');
  let doKiedy = null;
  if (b.do) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(b.do)), d = m && Date.UTC(+m[1], m[2] - 1, +m[3], 12);
    if (!d || `${m[1]}-${m[2]}-${m[3]}` !== new Date(d).toISOString().slice(0, 10)) throw new Blad(400, 'zla_data');
    doKiedy = polnocPL(d / 1000, 1) - 1; // 23:59:59 czasu polskiego, latem i zimą
    if (doKiedy <= teraz()) throw new Blad(400, 'zla_data');
  }
  const limit = b.limit ? +b.limit : null;
  if (limit !== null && !(Number.isInteger(limit) && limit > 0)) throw new Blad(400, 'zly_limit');
  let czas = ['once', 'repeating', 'forever'].includes(b.czas) ? b.czas : 'once', miesiace = czas === 'repeating' ? +b.miesiace : null;
  if (czas === 'repeating' && !(Number.isInteger(miesiace) && miesiace >= 1 && miesiace <= 36)) throw new Blad(400, 'zle_miesiace');
  if (miesiace === 1) { czas = 'once'; miesiace = null; } // to samo co pierwsza opłata, a opis brzmi „za pierwszy miesiąc”
  // publiczny: kod ogłoszony klientom, jego cena liczy się do najniższej ceny z 30 dni przy kolejnych obniżkach; false = kod indywidualny
  return { kod, typ, wartosc, produkty, do: doKiedy, limit, uzyte: 0, aktywny: true, czas, miesiace, publiczny: b.publiczny !== false };
}

// Kupon w Stripe dla kodu r. Kuponu w Stripe nie da się zmienić (oprócz nazwy), więc edycja zakłada nowy.
// max_redemptions = ile użyć jeszcze zostało (nowy kupon liczy od zera, licznik kodu prowadzi Worker).
function kuponStripe(h, env, r) {
  return h.stripe(env, 'POST', 'coupons', {
    name: r.kod, duration: r.czas, ...(r.czas === 'repeating' ? { duration_in_months: r.miesiace } : {}),
    ...(r.typ === 'procent' ? { percent_off: r.wartosc } : { amount_off: r.wartosc, currency: 'pln' }),
    ...(r.limit ? { max_redemptions: r.limit - (r.uzyte || 0) } : {}), ...(r.do ? { redeem_by: r.do } : {}),
    metadata: { kod: r.kod, zrodlo: 'admin' } });
}
const WARUNKI = ['typ', 'wartosc', 'do', 'limit', 'czas', 'miesiace'];

async function wszystkieKody(env) {
  const lista = [];
  let cursor;
  do {
    const l = await env.DOSTEP.list({ prefix: 'r:', cursor, limit: 1000 });
    lista.push(...(await Promise.all(l.keys.map(k => env.DOSTEP.get(k.name, 'json')))).filter(Boolean));
    cursor = l.list_complete ? null : l.cursor;
  } while (cursor);
  return lista;
}
const doKodu = h => id => { const p = h.produkt(id); return !!p && p.rodzaj !== 'usluga'; };

// h: {Blad, json, cialo, zalogowany, produkt, stripe, limitIP, admini, historiaCen}
export async function obsluzRabaty(req, env, s, M, h) {
  if (s === '/api/rabat' && M === 'POST') {
    await h.limitIP(env, req, 'rabat', 60);
    const b = await h.cialo(req), p = h.produkt(b.produkt, h.walutaDla(b.jezyk === 'en' ? 'en' : 'pl'));
    if (!p) throw new h.Blad(400, 'zly_produkt');
    const { r, cena } = await sprawdzKod(env, b.kod, p, h.Blad, h.historiaCen(p.id, 'eur'));
    // Abonament: rabat raz na konto. Zalogowanemu mówimy o tym od razu; niezalogowany widzi cenę, a kasa poprosi o logowanie
    if (p.rodzaj === 'abonament') {
      let konto = null;
      try { konto = await h.zalogowany(env, req); } catch (e) { /* podgląd bez logowania */ }
      if (konto) await h.wymagajRabatuAbonamentu(env, konto);
    }
    // Informacja o obniżce: najniższa cena z 30 dni przed nią (albo od początku sprzedaży), bezpośrednio po wpisaniu kodu
    const naj = najnizszaCena({ r, kody: await wszystkieKody(env), idProduktu: p.id, historia: h.historiaCen(p.id, p.waluta), teraz: teraz(), cenaPoRabacie, minimum: minimum(p) });
    return h.json({ kod: r.kod, opis: opisRabatu(r, p, naj && naj.cena), najnizsza: naj, cena, przed: p.cena, waluta: p.waluta, abonament: p.rodzaj === 'abonament', do: r.do || null, limit: r.limit || null,
      ...(p.rodzaj === 'abonament' ? { czas: r.czas, miesiace: r.miesiace, interwal: p.interwal, warunki: warunkiAbonamentu(r, p, cena), zasady: ZASADY_KODU_ABONAMENTU } : {}) });
  }
  if (!s.startsWith('/api/admin/rabaty')) return null;
  const ja = await h.zalogowany(env, req);
  if (!h.admini(env).includes(ja)) throw new h.Blad(403, 'nie_admin');

  if (s === '/api/admin/rabaty' && M === 'GET') {
    const lista = await wszystkieKody(env);
    lista.sort((a, b) => (b.utworzono || 0) - (a.utworzono || 0));
    return h.json({ kody: lista.map(r => ({ ...r, opis: opisRabatu(r) })) });
  }
  if (s === '/api/admin/rabaty' && M === 'POST') {
    const r = nowyKod(await h.cialo(req), doKodu(h), h.Blad);
    if (await env.DOSTEP.get('r:' + r.kod)) throw new h.Blad(409, 'kod_istnieje');
    const kupon = await kuponStripe(h, env, r);
    const zapis = { ...r, kupon: kupon.id, utworzono: teraz(), przez: ja };
    await env.DOSTEP.put('r:' + r.kod, JSON.stringify(zapis));
    return h.json({ ok: true, kod: { ...zapis, opis: opisRabatu(zapis) } });
  }
  if (s === '/api/admin/rabaty/edytuj' && M === 'POST') {
    const b = await h.cialo(req), k = 'r:' + normKod(b.kod), stary = await env.DOSTEP.get(k, 'json');
    if (!stary) throw new h.Blad(404, 'kod_nieznany');
    const n = nowyKod({ publiczny: stary.publiczny, ...b, kod: stary.kod }, doKodu(h), h.Blad);
    if (n.limit !== null && n.limit <= (stary.uzyte || 0)) throw new h.Blad(400, 'limit_ponizej_uzyc');
    const zapis = { ...stary, ...n, uzyte: stary.uzyte || 0, aktywny: true, zmieniono: teraz(), zmienil: ja };
    delete zapis.wylaczono; delete zapis.wylaczyl; delete zapis.wyczerpano;
    // Sam zakres produktów sprawdza Worker, więc kupon zostaje; inne warunki (albo ponowne włączenie) = nowy kupon
    const nowyKupon = !stary.aktywny || WARUNKI.some(p => (stary[p] ?? null) !== (n[p] ?? null));
    if (nowyKupon) zapis.kupon = (await kuponStripe(h, env, zapis)).id;
    // Cała historia, bez ucinania: z niej liczy się najniższa cena z 30 dni (najnizsza.js)
    zapis.historia = [...(stary.historia || []), { kiedy: zapis.zmieniono, kto: ja,
      przed: Object.fromEntries([...WARUNKI, 'produkty', 'aktywny', 'kupon', 'publiczny', 'wylaczono', 'wyczerpano'].map(p => [p, stary[p] ?? null])) }];
    await env.DOSTEP.put(k, JSON.stringify(zapis));
    // Stary kupon usuwamy dopiero po zapisie nowego: nowe zakupy idą na nowy, abonamenty ze starym rabatem go zachowują
    if (nowyKupon && stary.aktywny && stary.kupon) { try { await h.stripe(env, 'DELETE', 'coupons/' + encodeURIComponent(stary.kupon)); } catch (e) { /* już usunięty */ } }
    return h.json({ ok: true, nowyKupon, kod: { ...zapis, opis: opisRabatu(zapis) } });
  }
  if (s === '/api/admin/rabaty/wylacz' && M === 'POST') {
    const k = 'r:' + normKod((await h.cialo(req)).kod), r = await env.DOSTEP.get(k, 'json');
    if (!r) throw new h.Blad(404, 'kod_nieznany');
    if (r.aktywny) {
      // Usunięty kupon nie działa w nowych zakupach; abonamenty z już naliczonym rabatem zostają bez zmian
      try { await h.stripe(env, 'DELETE', 'coupons/' + encodeURIComponent(r.kupon)); } catch (e) { /* kupon już usunięty w Stripe */ }
      r.aktywny = false; r.wylaczono = teraz(); r.wylaczyl = ja;
      await env.DOSTEP.put(k, JSON.stringify(r));
    }
    return h.json({ ok: true, kod: { ...r, opis: opisRabatu(r) } });
  }
  throw new h.Blad(404, 'brak');
}
