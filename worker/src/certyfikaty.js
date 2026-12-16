// Kursy House of EBM — zapis postępu na serwerze i certyfikaty ukończenia. (c) 2026 Piotr Spychalski · kod: MIT
//   GET  /api/postep/<kurs>            → postęp zalogowanego w kursie + stan certyfikatu
//   POST /api/postep/<kurs>  {start: id, ukonczone:[id]} → wejście do lekcji (liczy czas) i ukończone lekcje (nigdy nie cofa)
//   GET  /api/quiz/<kurs>/<lekcja>     → próby quizu na koncie {proby, limit, zostalo, zaliczony, najlepszy}
//   POST /api/quiz/<kurs>/<lekcja> {odp:[[indeksy zaznaczonych]…]} → ocena quizu na serwerze (+ zapis, gdy zalogowany)
//   POST /api/certyfikat/<kurs> {imie}  → wydaje certyfikat (albo zwraca już wydany)
//   GET  /api/certyfikat/<numer>       → publiczna weryfikacja (bez e-maila)
// Dowód ukończenia: wszystkie lekcje kursu ukończone i każdy quiz zaliczony na PROG (quizy ocenia serwer z kluczy w
// PROGRAM; przeglądarka wysyła tylko zaznaczone odpowiedzi). Quiz: najwyżej LIMIT_PROB prób na konto, bez odnowienia;
// odblokowuje admin (POST /api/admin/proby). Lekcja: serwer przyjmuje „ukończona” dopiero po czasie spędzonym w lekcji
// (PROGRAM.min: film 40% długości, tekst czas szybkiego czytania), liczonym od zgłoszenia wejścia (start) do
// następnego wejścia, najwyżej SESJA_MAX na jedno wejście.
// Certyfikat: kurs płatny — każdy z dostępem (zakup, pakiet, abonament); kurs publiczny lub „po zalogowaniu” — tylko
// osoba z płatnym dostępem (kupiony kurs albo aktywny pakiet/abonament). Wydany zostaje ważny po wygaśnięciu pakietu.
// Abonament z kodem rabatowym (Regulamin § 7 ust. 3 lit. g): certyfikat po 8 tygodniach od zakupu i po opłacie za drugi
// miesiąc, chyba że jest też płatny dostęp poza abonamentem → 409 certyfikat_za_wczesnie {od, czekaNaOplate, koniec}.
// KV (DOSTEP): p:<email>:<kurs> = {done:{id:kiedy}, quiz:{id:{dobrze,z,kiedy}}, proby:{id:n}, czas:{id:s}, akt:{id,t}, od}
//              cert:<numer> = {nr, imie, kurs, tytul, wideoMin, kiedy, wazny, lang}, po unieważnieniu tylko {nr, wazny: false, lang}
//              (tools/uniewaznij-certyfikat.cjs); w u:<email>: certyfikaty {kurs bazowy: numer}, imie
import { PROGRAM } from './tresc.gen.js';

export const PROG = 0.7;
export const LIMIT_PROB = 3;
export const SESJA_MAX = 4 * 3600; // najwięcej czasu z jednego wejścia do lekcji
// Pierwsza wersja Regulaminu z § 7 ust. 3 lit. g. Zakupy na wcześniejszych wersjach nie mają blokady, więc REGULAMIN_WERSJA
// (wrangler.toml) wydania z tą zasadą musi być równa tej wartości albo późniejsza. Końcówka „-2”: tekst bez tej zasady też ma
// datę 16.12.2026 i oznaczenie „2026-12-16” (na żywo od 15.12), a porównanie musi je rozróżnić.
export const REGULAMIN_Z_BLOKADA = '2026-12-16-2';
export const BLOKADA_S = 56 * 86400;
const ALFABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // bez 0/O, 1/I/L
const NR = /^HOEBM-[A-Z0-9]{2,8}-\d{2}-[2-9A-HJKMNP-Z]{6}$/;
const teraz = () => Math.floor(Date.now() / 1000);
// Slug i id lekcji pochodzą z adresu: „constructor” itp. nie może trafić w Object.prototype
const wpis = (o, k) => o && Object.hasOwn(o, k) ? o[k] : null;

// Ocena quizu: pytanie zaliczone, gdy zaznaczono dokładnie poprawne odpowiedzi. ocenPytania → [true/false…] albo null (zły format)
export function ocenPytania(klucz, odp) {
  if (!Array.isArray(odp) || odp.length !== klucz.length) return null;
  const w = [];
  for (let i = 0; i < klucz.length; i++) {
    const z = odp[i];
    if (!Array.isArray(z) || z.length > 50 || !z.every(x => Number.isInteger(x))) return null;
    const a = [...new Set(z)].sort((x, y) => x - y), b = klucz[i];
    w.push(a.length === b.length && a.every((x, j) => x === b[j]));
  }
  return w;
}
export const zaliczony = q => !!q && q.z > 0 && q.dobrze / q.z >= PROG - 1e-9;

export function stanKursu(prog, p) {
  const brakLekcji = prog.lekcje.filter(id => !p.done[id]);
  const quizyDoZaliczenia = Object.keys(prog.quizy).filter(id => !zaliczony(p.quiz[id]));
  return { lekcji: prog.lekcje.length, ukonczonych: prog.lekcje.length - brakLekcji.length,
    quizyDoZaliczenia, ukonczony: !brakLekcji.length && !quizyDoZaliczenia.length };
}

// Metadane p:<email>:<kurs> — skrót dla listy w /admin/ bez czytania każdego rekordu: u = ukończone lekcje, q = zaliczone quizy,
// o = ostatnia aktywność (wejście, ukończenie albo quiz). Każdy zapis postępu idzie przez zapiszPostep, żeby skrót był aktualny.
export function skrotPostepu(prog, p) {
  const st = stanKursu(prog, { done: {}, quiz: {}, ...p });
  return { u: st.ukonczonych, q: Object.keys(prog.quizy).length - st.quizyDoZaliczenia.length, v: 1,
    o: Math.max(0, (p.akt && p.akt.t) || 0, ...Object.values(p.done || {}), ...Object.values(p.quiz || {}).map(x => x.kiedy || 0)) || null };
}
export const zapiszPostep = (env, klucz, prog, p) => env.DOSTEP.put(klucz, JSON.stringify(p), { metadata: skrotPostepu(prog, p) });

// Czas spędzony w lekcji (s): zamknięte wejścia + bieżące, jeśli to ta lekcja
export function czasWLekcji(p, id, t) {
  const biez = p.akt && p.akt.id === id ? Math.max(0, Math.min(t - p.akt.t, SESJA_MAX)) : 0;
  return ((p.czas || {})[id] || 0) + biez;
}
export function wejdz(p, id, t) {
  if (p.akt && p.akt.id !== id) p.czas = { ...(p.czas || {}), [p.akt.id]: czasWLekcji(p, p.akt.id, t) };
  else if (p.akt) p.czas = { ...(p.czas || {}), [id]: czasWLekcji(p, id, t) };
  p.akt = { id, t };
}
const brakCzasu = (prog, p, id, t) => Math.max(0, Math.ceil(((prog.min || {})[id] || 0) - czasWLekcji(p, id, t)));
const stanProb = (p, id) => {
  const proby = (p.proby || {})[id] || 0, zal = zaliczony(p.quiz[id]);
  return { proby, limit: LIMIT_PROB, zostalo: zal ? null : Math.max(0, LIMIT_PROB - proby), zaliczony: zal,
    zablokowany: !zal && proby >= LIMIT_PROB, najlepszy: p.quiz[id] ? p.quiz[id].dobrze : null };
};
export const zablokowane = (prog, p) => Object.keys(prog.quizy).filter(id => stanProb(p, id).zablokowany);

// E-mail z certyfikatem w języku ukończonej wersji kursu
const MAIL = {
  pl: { temat: t => `Certyfikat ukończenia: ${t}`, tresc: (t, nr, imie, adres) => [`Gratulujemy ukończenia kursu „${t}”.`, '',
    `Certyfikat nr ${nr} (wystawiony dla: ${imie}) możesz pobrać i zapisać jako PDF pod adresem:`, adres, '',
    'Pod tym samym adresem każdy, komu podasz numer, sprawdzi, że certyfikat jest prawdziwy.', '', 'House of EBM · info@houseofebm.com'] },
  en: { temat: t => `Certificate of completion: ${t}`, tresc: (t, nr, imie, adres) => [`Congratulations on completing “${t}”.`, '',
    `Certificate no. ${nr} (issued to: ${imie}) is available to download and save as a PDF at:`, adres, '',
    'Anyone you give the number to can check at the same address that the certificate is genuine.', '', 'House of EBM · info@houseofebm.com'] },
};
export function numer(slug, kiedy = teraz(), los = crypto.getRandomValues(new Uint8Array(6))) {
  const kod = (slug.replace(/^ebm-/, '').replace(/[^a-z0-9]/g, '').toUpperCase() || 'X').slice(0, 8);
  const rr = String(new Date(kiedy * 1000).getUTCFullYear()).slice(2);
  return `HOEBM-${kod}-${rr}-${[...los].map(b => ALFABET[b % ALFABET.length]).join('')}`;
}
export function okImie(s) {
  const t = String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  return t.length >= 3 && t.length <= 80 && /^[\p{L}][\p{L}\p{M} .'’-]*[\p{L}.]$/u.test(t) && /\s/.test(t) ? t : null;
}

// Usunięcie konta (/api/konto/usun w index.js): kasuje postęp we wszystkich kursach. Wydane certyfikaty (cert:<numer>:
// imię i nazwisko, kurs, data, bez e-maila) zostają ważne.
export async function usunDaneKursanta(env, email) {
  for (const slug of Object.keys(PROGRAM)) await env.DOSTEP.delete(`p:${email}:${slug}`);
}

// Quiz oceniany na serwerze: przeglądarka nie dostaje kluczy (/api/tresc i build.js je usuwają), wysyła zaznaczone odpowiedzi.
// Zalogowany z dostępem: LIMIT_PROB prób do zaliczenia (potem 403 limit_prob, odblokowuje admin); po nieudanej próbie
// wynik i które pytania są dobrze, poprawne odpowiedzi i wyjaśnienia dopiero po zaliczeniu. Próby po zaliczeniu się nie liczą.
// Bez logowania (tylko kursy otwarte): sam wynik ogólny, bez wskazania pytań i kluczy, bez zapisu, limit zapytań na IP —
// ćwiczenie anonimowo nie zdradza, które odpowiedzi są dobre, a wynik do certyfikatu powstaje tylko na koncie.
async function obsluzQuiz(req, env, slug, id, M, h) {
  const prog = wpis(PROGRAM, slug), klucz = prog && wpis(prog.quizy, id);
  if (!klucz) throw new h.Blad(404, 'brak_quizu');
  const auth = req.headers.get('Authorization');
  const email = auth || M === 'GET' || !h.maDostep(null, slug) ? await h.zalogowany(env, req) : null;
  if (email && !h.maDostep(await h.wczytaj(env, email), slug)) throw new h.Blad(403, 'brak_dostepu');
  const kluczP = `p:${email}:${slug}`;
  const p = email ? { done: {}, quiz: {}, od: null, ...((await env.DOSTEP.get(kluczP, 'json')) || {}) } : null;
  if (M === 'GET') return h.json({ kurs: slug, id, z: klucz.length, prog: PROG, ...stanProb(p, id) });

  if (!email) await h.limitIP(env, req, 'quiz', 60);
  const b = await h.cialo(req), wyniki = ocenPytania(klucz, b.odp);
  if (!wyniki) throw new h.Blad(400, 'zle_odpowiedzi');
  const dobrze = wyniki.filter(Boolean).length, z = klucz.length, ok = zaliczony({ dobrze, z });
  if (!email) return h.json({ kurs: slug, id, dobrze, z, zaliczony: ok, prog: PROG, zapisano: false });

  const przed = stanProb(p, id);
  if (przed.zablokowany) throw new h.Blad(403, 'limit_prob');
  const t = teraz();
  if (!przed.zaliczony) p.proby = { ...(p.proby || {}), [id]: przed.proby + 1 };
  if (!p.done[id]) p.done[id] = t;
  if (!p.quiz[id] || dobrze > p.quiz[id].dobrze) p.quiz[id] = { dobrze, z, kiedy: t };
  p.od = p.od || t;
  await zapiszPostep(env, kluczP, prog, p);
  const po = stanProb(p, id);
  return h.json({ kurs: slug, id, dobrze, z, wyniki, prog: PROG, zapisano: true, ...po, zaliczony: ok, zaliczonyKiedys: po.zaliczony,
    ...(po.zaliczony ? { poprawne: klucz, why: (prog.why || {})[id] || null } : {}) });
}

// Numer zapisany na koncie liczy się tylko, gdy certyfikat istnieje i jest ważny. Usunięty (sprzeciw, Polityka 3.4) albo
// unieważniony (Regulamin § 8 ust. 6): konto go nie pokazuje i można wystawić nowy.
export async function wydanyCertyfikat(env, nr) {
  const c = nr ? await env.DOSTEP.get('cert:' + nr, 'json') : null;
  return c && c.wazny !== false ? nr : null;
}

// Blokada certyfikatu przy Abonamencie z kodem. null = można wydać; {od, czekaNaOplate, koniec?} = jeszcze nie (koniec: ostatni
// dzień dostępu, gdy abonament jest anulowany); {nieznana: true} = brak danych albo błąd odczytu, więc nie wydajemy na ślepo.
// Wołać tylko dla osoby z prawem do certyfikatu i bez wydanego wcześniej.
export async function blokadaKodu(env, rek, slug, h, t = teraz()) {
  const bez = { ...rek, abonament: null };
  if (h.platne().includes(slug) ? h.maDostep(bez, slug) : h.platnyDostep(bez)) return null;
  const a = rek.abonament;
  if (!a || !a.id) return { nieznana: true };
  // Wcześniejsza wersja Regulaminu. Zakup bez zapisanej wersji też jest wcześniejszy: kasa od dawna jej wymaga (wymagajRegulaminu)
  const stare = z => !z.regulamin || z.regulamin < REGULAMIN_Z_BLOKADA;
  const abon = Object.values(rek.zakupy || {}).filter(z => z.abonament), z = abon.find(x => x.subskrypcja === a.id);
  // Zakupy sprzed zapisywania numeru subskrypcji są też sprzed blokady
  if (!z) return abon.length && abon.every(x => !x.subskrypcja && stare(x)) ? null : { nieznana: true };
  if (!z.rabat || stare(z)) return null;
  let oplaty;
  try { oplaty = (await h.abonamentyZKodem(env, rek)).find(x => x.subskrypcja === a.id).oplaty; }
  catch (e) { console.error('blokada certyfikatu', e.message); return { nieznana: true }; }
  if (!z.kiedy || !oplaty.length) return { nieznana: true }; // pierwsza opłata jest zapisywana przy zakupie
  // Pierwszą opłatę zapisuje zakup, w tej samej chwili; kolejna przychodzi po miesiącu. Zwrot części jej nie cofa.
  const druga = oplaty.some(o => o.kiedy > z.kiedy + 7 * 86400 && o.kwota > 0 && !o.zwrocona), od = z.kiedy + BLOKADA_S;
  if (druga && t >= od) return null;
  return { od, czekaNaOplate: !druga, ...(a.koniec && a.do ? { koniec: a.do } : {}) };
}

// Pomocnicze z index.js: {Blad, json, cialo, zalogowany, wczytaj, zapisz, maDostep, platne, platnyDostep, abonamentyZKodem, limitIP, wyslij, adresWeryfikacji}
export async function obsluzCertyfikaty(req, env, s, M, h) {
  const mq = /^\/api\/quiz\/([a-z0-9-]+)\/([A-Za-z0-9_-]+)$/.exec(s);
  if (mq && (M === 'POST' || M === 'GET')) return obsluzQuiz(req, env, mq[1], mq[2], M, h);
  const mp = /^\/api\/postep\/([a-z0-9-]+)$/.exec(s);
  const mc = /^\/api\/certyfikat\/([A-Za-z0-9-]+)$/.exec(s);
  if (!mp && !mc) return null;

  if (mc && M === 'GET' && NR.test(mc[1])) {
    const c = await env.DOSTEP.get('cert:' + mc[1], 'json');
    if (!c) throw new h.Blad(404, 'brak_certyfikatu');
    // Unieważniony: strona pokazuje tylko, że cofnięty, więc danych osoby nie wydajemy (Regulamin § 8 ust. 6)
    if (c.wazny === false) return h.json({ nr: c.nr, wazny: false, lang: c.lang || 'pl' });
    return h.json({ nr: c.nr, imie: c.imie, kurs: c.kurs, tytul: c.tytul, wideoMin: c.wideoMin, kiedy: c.kiedy, wazny: true, lang: c.lang || 'pl' });
  }

  const slug = (mp || mc)[1], prog = wpis(PROGRAM, slug);
  if (!prog) throw new h.Blad(404, 'brak_kursu');
  const email = await h.zalogowany(env, req);
  const rek = await h.wczytaj(env, email);
  if (!h.maDostep(rek, slug)) throw new h.Blad(403, 'brak_dostepu');
  const kluczP = `p:${email}:${slug}`;
  const p = { done: {}, quiz: {}, od: null, ...((await env.DOSTEP.get(kluczP, 'json')) || {}) };
  // Certyfikat: kurs płatny — dostęp wystarcza; pozostałe — trzeba mieć płatny dostęp do czegokolwiek
  const uprawniony = h.platne().includes(slug) || h.platnyDostep(rek);
  // Jeden certyfikat na kurs: wersje językowe (ebm-201-en → ebm-201) dzielą wpis w u:<email>.certyfikaty pod slugiem bazowym;
  // wydajemy go w języku wersji ukończonej jako pierwsza, druga wersja pokazuje ten sam numer (postęp i próby liczą się osobno)
  const baza = prog.baza || slug;
  const certyfikaty = { ...(rek.certyfikaty || {}) };
  if (certyfikaty[baza] && !(await wydanyCertyfikat(env, certyfikaty[baza]))) delete certyfikaty[baza];
  const blokada = uprawniony && !certyfikaty[baza] ? await blokadaKodu(env, rek, slug, h) : null;
  const odpowiedz = () => ({ kurs: slug, done: Object.keys(p.done), quiz: Object.fromEntries(Object.entries(p.quiz).map(([id, q]) => [id, q.dobrze])),
    ...stanKursu(prog, p), prog: PROG, uprawniony, certyfikat: certyfikaty[baza] || null, imie: rek.imie || null,
    limitProb: LIMIT_PROB, zablokowane: zablokowane(prog, p), ...(blokada ? { blokada } : {}), ...extra });
  let extra = {};

  if (mp && M === 'GET') return h.json(odpowiedz());

  if (mp && M === 'POST') {
    // Wyniki quizów (pole „quizy” starszych wersji strony) liczy tylko POST /api/quiz z limitem prób: tu są pomijane
    const b = await h.cialo(req), t = teraz(), zaMalo = {};
    let zmiana = false;
    if (typeof b.start === 'string' && prog.lekcje.includes(b.start)) { wejdz(p, b.start, t); zmiana = true; }
    for (const id of Array.isArray(b.ukonczone) ? b.ukonczone.slice(0, 500) : []) {
      if (typeof id !== 'string' || !prog.lekcje.includes(id) || p.done[id]) continue;
      const brak = brakCzasu(prog, p, id, t);
      if (brak) zaMalo[id] = brak; else { p.done[id] = t; zmiana = true; }
    }
    if (zmiana) { p.od = p.od || t; await zapiszPostep(env, kluczP, prog, p); } // KV: zapis tylko przy zmianie
    extra = { zaMalo };
    if (typeof b.start === 'string' && prog.lekcje.includes(b.start))
      extra.lekcja = { id: b.start, ukonczona: !!p.done[b.start], brakuje: brakCzasu(prog, p, b.start, t) };
    return h.json(odpowiedz());
  }

  if (mc && M === 'POST') {
    if (certyfikaty[baza]) return h.json({ nr: certyfikaty[baza], adres: h.adresWeryfikacji(env, certyfikaty[baza]) });
    if (!uprawniony) throw new h.Blad(403, 'certyfikat_platny');
    if (!stanKursu(prog, p).ukonczony) throw new h.Blad(409, 'kurs_nieukonczony');
    if (blokada && blokada.nieznana) throw new h.Blad(503, 'certyfikat_sprobuj_pozniej');
    if (blokada) return h.json({ blad: 'certyfikat_za_wczesnie', ...blokada }, 409);
    const imie = okImie((await h.cialo(req)).imie);
    if (!imie) throw new h.Blad(400, 'zle_imie');
    const kiedy = teraz();
    let nr;
    for (let i = 0; i < 5 && !nr; i++) { const x = numer(slug, kiedy); if (!(await env.DOSTEP.get('cert:' + x))) nr = x; }
    if (!nr) throw new h.Blad(500, 'numer');
    await env.DOSTEP.put('cert:' + nr, JSON.stringify({ nr, imie, kurs: slug, tytul: prog.tytul, wideoMin: prog.wideoMin, kiedy, wazny: true, lang: prog.lang || 'pl' }));
    const rek2 = await h.wczytaj(env, email); // świeży odczyt tuż przed zapisem
    const juz = (rek2.certyfikaty || {})[baza]; // wyścig: druga wersja wystawiona w tej samej chwili
    if (await wydanyCertyfikat(env, juz)) { await env.DOSTEP.delete('cert:' + nr); return h.json({ nr: juz, adres: h.adresWeryfikacji(env, juz) }); }
    rek2.certyfikaty = { ...(rek2.certyfikaty || {}), [baza]: nr };
    rek2.imie = imie;
    await h.zapisz(env, email, rek2);
    const adres = h.adresWeryfikacji(env, nr);
    try {
      const m = MAIL[prog.lang] || MAIL.pl;
      await h.wyslij(env, email, m.temat(prog.tytul), m.tresc(prog.tytul, nr, imie, adres).join('\n'));
    } catch (e) { console.error('certyfikat e-mail', e.message); }
    return h.json({ nr, adres });
  }
  throw new h.Blad(404, 'brak');
}
