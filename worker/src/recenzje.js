// Kursy House of EBM — recenzje kursów z oceną przydatności (1–5 gwiazdek). (c) 2026 Piotr Spychalski · kod: MIT
// Recenzja jest publiczna dopiero po zatwierdzeniu przez właściciela w /admin/ (zakładka „Recenzje”).
//   GET  /api/recenzje                    → oceny wszystkich kursów {oceny: {kurs: {srednia, ile}}} (katalog, publiczne)
//   GET  /api/recenzje/<kurs>             → opublikowane recenzje, średnia i liczba ocen; z sesją także „moja” i „mozna”
//   POST /api/recenzje/<kurs> {ocena, tekst, podpis} → nowa albo poprawiona recenzja (zalogowany z dostępem do kursu);
//                                            zawsze trafia do zatwierdzenia, także poprawka opublikowanej
//   POST /api/recenzje/<kurs>/usun        → kursant usuwa swoją recenzję
//   GET  /api/admin/recenzje              → wszystkie recenzje (z e-mailem), najnowsze najpierw
//   POST /api/admin/recenzje {kurs, email, akcja: "zatwierdz"|"odrzuc"|"usun"} → decyzja właściciela
//   POST /api/admin/recenzje/import       → recenzje z Thinkific (recenzje-thinkific.js) jako opublikowane, z polem
//                                            zrodlo: "thinkific"; klucz rec:<kurs>:thinkific-<n>. Jednorazowo dla każdego kursu (znacznik
//                                            recimport:thinkific:<kurs>), więc recenzja usunięta w panelu nie wraca; kurs, którego
//                                            jeszcze nie ma na stronie, zostaje na później
// KV (DOSTEP): rec:<kurs>:<email> = {kurs, email, ocena, tekst, podpis, stan: "oczekuje"|"opublikowana"|"odrzucona",
//              utworzono, zmieniono, decyzja: {kiedy, przez} | null}
//              recpub:<kurs> = {lista: [{ocena, tekst, podpis, kiedy}], srednia, ile} — gotowa lista publiczna,
//              przebudowywana po każdej decyzji (publiczny odczyt to jedno get, bez list())
//              recsum = {kurs: {srednia, ile}} — oceny do katalogu, aktualizowane razem z recpub
// Jedna recenzja na osobę i kurs. Usunięcie konta usuwa też jego recenzje (usunRecenzje, wołane z index.js).
import { PROGRAM } from './tresc.gen.js';
import { THINKIFIC } from './recenzje-thinkific.js';

const teraz = () => Math.floor(Date.now() / 1000);
const normEmail = e => String(e || '').trim().toLowerCase();
const OKURS = /^[a-z0-9-]{1,60}$/;
const TEKST_MAX = 1500, PODPIS_MIN = 2, PODPIS_MAX = 40;
const klucz = (kurs, email) => `rec:${kurs}:${email}`;
// Tekst bez znaków sterujących (poza nową linią), bez nadmiaru pustych linii
const czysc = (s, max) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '')
  .replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

function sprawdzRecenzje(b, Blad) {
  const ocena = Number(b && b.ocena);
  if (!Number.isInteger(ocena) || ocena < 1 || ocena > 5) throw new Blad(400, 'zla_ocena');
  const tekst = czysc(b.tekst, TEKST_MAX + 1);
  if (tekst.length > TEKST_MAX) throw new Blad(400, 'za_dlugi_tekst');
  const podpis = czysc(b.podpis, PODPIS_MAX + 1).replace(/\s+/g, ' ');
  if (podpis.length < PODPIS_MIN || podpis.length > PODPIS_MAX) throw new Blad(400, 'zly_podpis');
  if (/@|https?:|www\./i.test(podpis)) throw new Blad(400, 'zly_podpis'); // podpis to imię, nie e-mail ani link
  return { ocena, tekst, podpis };
}

const publiczna = r => ({ ocena: r.ocena, tekst: r.tekst, podpis: r.podpis, kiedy: r.zrodlo ? null : r.opublikowano || r.zmieniono,
  ...(r.tytul ? { tytul: r.tytul } : {}), ...(r.zrodlo ? { zrodlo: r.zrodlo } : {}) });
const dlaKursanta = r => r && { ocena: r.ocena, tekst: r.tekst, podpis: r.podpis, stan: r.stan, zmieniono: r.zmieniono };

async function wszystkieKlucze(env, prefix) {
  const out = [];
  let cursor;
  do {
    const l = await env.DOSTEP.list({ prefix, cursor, limit: 1000 });
    out.push(...l.keys);
    cursor = l.list_complete ? null : l.cursor;
  } while (cursor);
  return out;
}

// Lista publiczna kursu: tylko opublikowane, najnowsze najpierw. zmiany: {email: recenzja | null (usunięta)} zapisane przed
// chwilą; bierzemy je stąd, a nie z KV, bo list() i get() mogą przez około minutę pokazywać stan sprzed zapisu. Stan
// pozostałych czytamy z samych recenzji, nie z metadanych z list(): te spóźniają się przy kilku decyzjach pod rząd
async function listaPubliczna(env, kurs, zmiany) {
  const k = (await wszystkieKlucze(env, `rec:${kurs}:`)).map(x => x.name)
    .filter(n => !Object.keys(zmiany).some(e => n === klucz(kurs, e)));
  const rek = (await Promise.all(k.map(n => env.DOSTEP.get(n, 'json')))).concat(Object.values(zmiany)).filter(r => r && r.stan === 'opublikowana');
  rek.sort((a, b) => (b.opublikowano || 0) - (a.opublikowano || 0) || a.email.localeCompare(b.email, 'en', { numeric: true })); // przeniesione z Thinkific: w kolejności z Thinkific
  const ile = rek.length, srednia = ile ? Math.round(rek.reduce((s, r) => s + r.ocena, 0) / ile * 10) / 10 : null;
  return { lista: rek.map(publiczna), srednia, ile };
}
// Po każdej zmianie: listy publiczne kursów {kurs: {email: recenzja | null}} i oceny do katalogu. recsum zapisujemy raz,
// bo KV przyjmuje najwyżej jeden zapis tego samego klucza na sekundę
async function przebuduj(env, zmianyKursow) {
  const sum = (await env.DOSTEP.get('recsum', 'json')) || {};
  for (const [kurs, zmiany] of Object.entries(zmianyKursow)) {
    const pub = await listaPubliczna(env, kurs, zmiany);
    if (pub.ile) { await env.DOSTEP.put('recpub:' + kurs, JSON.stringify(pub)); sum[kurs] = { srednia: pub.srednia, ile: pub.ile }; }
    else { await env.DOSTEP.delete('recpub:' + kurs); delete sum[kurs]; }
  }
  await env.DOSTEP.put('recsum', JSON.stringify(sum));
  return sum;
}

async function zapiszRec(env, r) {
  await env.DOSTEP.put(klucz(r.kurs, r.email), JSON.stringify(r));
}

// Usunięcie konta: recenzje tej osoby znikają, listy publiczne są przebudowane
export async function usunRecenzje(env, email) {
  const zmiany = {};
  for (const kurs of Object.keys(PROGRAM)) if (await usunJedna(env, kurs, email)) zmiany[kurs] = { [email]: null };
  if (Object.keys(zmiany).length) await przebuduj(env, zmiany);
}
// Kasuje recenzję; true, gdy była opublikowana (trzeba przebudować listę)
async function usunJedna(env, kurs, email) {
  const r = await env.DOSTEP.get(klucz(kurs, email), 'json');
  if (r) await env.DOSTEP.delete(klucz(kurs, email));
  return !!r && r.stan === 'opublikowana';
}

// Kursy z recenzjami z Thinkific, które są już na stronie i nie zostały jeszcze przeniesione
async function doImportu(env) {
  const out = [];
  for (const kurs of Object.keys(THINKIFIC))
    if (Object.prototype.hasOwnProperty.call(PROGRAM, kurs) && !(await env.DOSTEP.get('recimport:thinkific:' + kurs))) out.push(kurs);
  return out;
}

const gwiazdki = n => '★'.repeat(n) + '☆'.repeat(5 - n);

// h: {Blad, json, cialo, zalogowany, wczytaj, maDostep, limitIP, admini, wyslij}
export async function obsluzRecenzje(req, env, s, M, h) {
  if (s === '/api/recenzje' && M === 'GET') {
    const sum = (await env.DOSTEP.get('recsum', 'json')) || {};
    return h.json({ oceny: Object.fromEntries(Object.entries(sum).filter(([k]) => Object.prototype.hasOwnProperty.call(PROGRAM, k))) },
      200, { 'Cache-Control': 'public, max-age=60' });
  }
  const mp = /^\/api\/recenzje\/([^/]+)(\/usun)?$/.exec(s);
  if (mp) {
    const kurs = mp[1];
    if (!OKURS.test(kurs) || !Object.prototype.hasOwnProperty.call(PROGRAM, kurs)) throw new h.Blad(404, 'brak_kursu');
    if (!mp[2] && M === 'GET') {
      const pub = (await env.DOSTEP.get('recpub:' + kurs, 'json')) || { lista: [], srednia: null, ile: 0 };
      let email = null;
      if (req.headers.get('Authorization')) { try { email = await h.zalogowany(env, req); } catch (e) { /* lista publiczna i bez sesji */ } }
      if (!email) return h.json(pub);
      const [moja, rek] = await Promise.all([env.DOSTEP.get(klucz(kurs, email), 'json'), h.wczytaj(env, email)]);
      return h.json({ ...pub, moja: dlaKursanta(moja), mozna: h.maDostep(rek, kurs) });
    }
    if (M !== 'POST') throw new h.Blad(405, 'metoda');
    const email = await h.zalogowany(env, req);
    if (mp[2]) {
      if (await usunJedna(env, kurs, email)) await przebuduj(env, { [kurs]: { [email]: null } });
      return h.json({ ok: true });
    }
    await h.limitIP(env, req, 'recenzja', 20);
    if (!h.maDostep(await h.wczytaj(env, email), kurs)) throw new h.Blad(403, 'brak_dostepu');
    const dane = sprawdzRecenzje(await h.cialo(req), h.Blad);
    const stara = await env.DOSTEP.get(klucz(kurs, email), 'json');
    if (stara && stara.ocena === dane.ocena && stara.tekst === dane.tekst && stara.podpis === dane.podpis)
      return h.json({ ok: true, moja: dlaKursanta(stara) }); // nic się nie zmieniło: bez ponownej moderacji
    const t = teraz();
    const r = { kurs, email, ...dane, stan: 'oczekuje', utworzono: stara ? stara.utworzono : t, zmieniono: t, decyzja: null };
    await zapiszRec(env, r);
    if (stara && stara.stan === 'opublikowana') await przebuduj(env, { [kurs]: { [email]: r } }); // poprawka znika z listy do czasu zatwierdzenia
    try {
      await h.wyslij(env, env.MAIL_RECENZJE || 'info@houseofebm.com', `Recenzja do zatwierdzenia: ${kurs} ${gwiazdki(dane.ocena)}`,
        `${stara ? 'Poprawiona recenzja' : 'Nowa recenzja'} kursu ${kurs}\n\nOcena przydatności: ${dane.ocena}/5 ${gwiazdki(dane.ocena)}\nPodpis: ${dane.podpis}\nKonto: ${email}\n\n${dane.tekst || '(bez komentarza)'}\n\nZatwierdź albo odrzuć w panelu: https://houseofebm.com/admin/ → Recenzje`);
    } catch (e) { console.error('recenzja: e-mail do właściciela', e && e.message); }
    return h.json({ ok: true, moja: dlaKursanta(r) });
  }

  if (!s.startsWith('/api/admin/recenzje')) return null;
  const ja = await h.zalogowany(env, req);
  if (!h.admini(env).includes(ja)) throw new h.Blad(403, 'nie_admin');
  if (s === '/api/admin/recenzje' && M === 'GET') {
    const k = await wszystkieKlucze(env, 'rec:');
    const lista = (await Promise.all(k.map(x => env.DOSTEP.get(x.name, 'json')))).filter(Boolean);
    lista.sort((a, b) => (a.stan === 'oczekuje') !== (b.stan === 'oczekuje') ? (a.stan === 'oczekuje' ? -1 : 1) : b.zmieniono - a.zmieniono);
    return h.json({ recenzje: lista, oczekuje: lista.filter(r => r.stan === 'oczekuje').length, thinkific: await doImportu(env) });
  }
  if (s === '/api/admin/recenzje/import' && M === 'POST') {
    let dodane = 0;
    const kursy = await doImportu(env), zmiany = {};
    for (const kurs of kursy) {
      const lista = THINKIFIC[kurs];
      zmiany[kurs] = {};
      for (let i = 0; i < lista.length; i++) {
        const email = `thinkific-${i + 1}`;
        if (await env.DOSTEP.get(klucz(kurs, email))) continue;
        const x = lista[i], t = teraz();
        await zapiszRec(env, zmiany[kurs][email] = { kurs, email, ocena: x.ocena, tytul: x.tytul || '', tekst: x.tekst || '', podpis: x.podpis, stan: 'opublikowana',
          zrodlo: 'thinkific', utworzono: t, zmieniono: t, opublikowano: 0, decyzja: { kiedy: t, przez: ja } });
        dodane++;
      }
    }
    if (kursy.length) await przebuduj(env, zmiany);
    for (const kurs of kursy) await env.DOSTEP.put('recimport:thinkific:' + kurs, String(teraz()));
    return h.json({ ok: true, dodane, czeka: await doImportu(env) });
  }
  if (s === '/api/admin/recenzje' && M === 'POST') {
    const b = await h.cialo(req), kurs = String(b.kurs || ''), email = normEmail(b.email);
    if (!OKURS.test(kurs)) throw new h.Blad(400, 'brak_kursu');
    const r = await env.DOSTEP.get(klucz(kurs, email), 'json');
    if (!r) throw new h.Blad(404, 'brak_recenzji');
    if (b.akcja === 'usun') {
      await env.DOSTEP.delete(klucz(kurs, email));
    } else {
      const stan = { zatwierdz: 'opublikowana', odrzuc: 'odrzucona' }[b.akcja];
      if (!stan) throw new h.Blad(400, 'zla_akcja');
      // Zatwierdzenie dotyczy dokładnie tej wersji, którą widział właściciel (kursant mógł ją w międzyczasie poprawić)
      if (b.zmieniono != null && +b.zmieniono !== r.zmieniono) throw new h.Blad(409, 'recenzja_zmieniona');
      r.stan = stan; r.decyzja = { kiedy: teraz(), przez: ja };
      if (stan === 'opublikowana') r.opublikowano = teraz();
      await zapiszRec(env, r);
    }
    const po = b.akcja === 'usun' ? null : r, sum = await przebuduj(env, { [kurs]: { [email]: po } });
    return h.json({ ok: true, recenzja: po, ...(sum[kurs] || { srednia: null, ile: 0 }) });
  }
  throw new h.Blad(404, 'brak');
}

