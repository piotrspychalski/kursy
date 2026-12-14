// Kursy House of EBM — zapis postępu na serwerze i certyfikaty ukończenia. (c) 2026 Piotr Spychalski · kod: MIT
//   GET  /api/postep/<kurs>            → postęp zalogowanego w kursie + stan certyfikatu
//   POST /api/postep/<kurs>  {ukonczone:[id], quizy:{id: [[indeksy zaznaczonych]…]}} → dopisuje postęp (nigdy nie cofa)
//   POST /api/quiz/<kurs>/<lekcja> {odp:[[indeksy zaznaczonych]…]} → ocena quizu na serwerze (+ zapis, gdy zalogowany)
//   POST /api/certyfikat/<kurs> {imie}  → wydaje certyfikat (albo zwraca już wydany)
//   GET  /api/certyfikat/<numer>       → publiczna weryfikacja (bez e-maila)
// Dowód ukończenia: wszystkie lekcje kursu ukończone i każdy quiz zaliczony na PROG (quizy ocenia serwer z kluczy w
// PROGRAM; przeglądarka wysyła tylko zaznaczone odpowiedzi). Film liczy się jako ukończony po 90% (zgłasza odtwarzacz).
// Certyfikat: kurs płatny — każdy z dostępem (zakup, pakiet, abonament); kurs publiczny lub „po zalogowaniu” — tylko
// osoba z płatnym dostępem (kupiony kurs albo aktywny pakiet/abonament). Wydany zostaje ważny po wygaśnięciu pakietu.
// KV (DOSTEP): p:<email>:<kurs> = {done:{id:kiedy}, quiz:{id:{dobrze,z,kiedy}}, od}
//              cert:<numer> = {nr, imie, kurs, tytul, wideoMin, kiedy, wazny}; w u:<email>: certyfikaty {kurs: numer}, imie
import { PROGRAM } from './tresc.gen.js';

export const PROG = 0.7;
const ALFABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // bez 0/O, 1/I/L
const NR = /^HOEBM-[A-Z0-9]{2,8}-\d{2}-[2-9A-HJKMNP-Z]{6}$/;
const teraz = () => Math.floor(Date.now() / 1000);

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
export function ocenQuiz(klucz, odp) { const w = ocenPytania(klucz, odp); return w && w.filter(Boolean).length; }
export const zaliczony = q => !!q && q.z > 0 && q.dobrze / q.z >= PROG - 1e-9;

export function stanKursu(prog, p) {
  const brakLekcji = prog.lekcje.filter(id => !p.done[id]);
  const quizyDoZaliczenia = Object.keys(prog.quizy).filter(id => !zaliczony(p.quiz[id]));
  return { lekcji: prog.lekcje.length, ukonczonych: prog.lekcje.length - brakLekcji.length,
    quizyDoZaliczenia, ukonczony: !brakLekcji.length && !quizyDoZaliczenia.length };
}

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
// imię i nazwisko, kurs, data, bez e-maila) zostają ważne, chyba że usunCertyfikaty=true (wtedy znikają też z weryfikacji).
export async function usunDaneKursanta(env, email, rek, usunCertyfikaty = false) {
  for (const slug of Object.keys(PROGRAM)) await env.DOSTEP.delete(`p:${email}:${slug}`);
  if (usunCertyfikaty) for (const nr of Object.values((rek && rek.certyfikaty) || {})) await env.DOSTEP.delete('cert:' + nr);
}

// Quiz oceniany na serwerze: przeglądarka nie dostaje kluczy (/api/tresc je usuwa), wysyła zaznaczone odpowiedzi.
// Odpowiedź: wynik i które pytania są dobrze; poprawne odpowiedzi i wyjaśnienia dopiero po zaliczeniu (≥ PROG), żeby
// jedno „puste” podejście nie zdradzało klucza. Zalogowany z dostępem: zapis najlepszego wyniku i ukończenia lekcji.
// Kurs publiczny bez logowania: sama ocena, bez zapisu. wyjasnienia(slug, id) → [why…] z płatnej treści (index.js).
async function obsluzQuiz(req, env, slug, id, h) {
  const prog = PROGRAM[slug], klucz = prog && prog.quizy[id];
  if (!klucz) throw new h.Blad(404, 'brak_quizu');
  const auth = req.headers.get('Authorization');
  const email = auth || !h.maDostep(null, slug) ? await h.zalogowany(env, req) : null;
  if (email && !h.maDostep(await h.wczytaj(env, email), slug)) throw new h.Blad(403, 'brak_dostepu');
  const b = await h.cialo(req), wyniki = ocenPytania(klucz, b.odp);
  if (!wyniki) throw new h.Blad(400, 'zle_odpowiedzi');
  const dobrze = wyniki.filter(Boolean).length, z = klucz.length, q = { dobrze, z };
  let najlepszy = dobrze;
  if (email) {
    const kluczP = `p:${email}:${slug}`, t = teraz();
    const p = { done: {}, quiz: {}, od: null, ...((await env.DOSTEP.get(kluczP, 'json')) || {}) };
    let zmiana = false;
    if (!p.done[id]) { p.done[id] = t; zmiana = true; }
    if (!p.quiz[id] || dobrze > p.quiz[id].dobrze) { p.quiz[id] = { dobrze, z, kiedy: t }; zmiana = true; }
    najlepszy = p.quiz[id].dobrze;
    if (zmiana) { p.od = p.od || t; await env.DOSTEP.put(kluczP, JSON.stringify(p)); }
  }
  const ok = zaliczony(q);
  return h.json({ kurs: slug, id, dobrze, z, wyniki, zaliczony: ok, prog: PROG, najlepszy, zapisano: !!email,
    ...(ok ? { poprawne: klucz, why: h.wyjasnienia(slug, id) } : {}) });
}

// Pomocnicze z index.js: {Blad, json, cialo, zalogowany, wczytaj, zapisz, maDostep, platne, platnyDostep, wyslij, adresWeryfikacji, wyjasnienia}
export async function obsluzCertyfikaty(req, env, s, M, h) {
  const mq = /^\/api\/quiz\/([a-z0-9-]+)\/([A-Za-z0-9_-]+)$/.exec(s);
  if (mq && M === 'POST') return obsluzQuiz(req, env, mq[1], mq[2], h);
  const mp = /^\/api\/postep\/([a-z0-9-]+)$/.exec(s);
  const mc = /^\/api\/certyfikat\/([A-Za-z0-9-]+)$/.exec(s);
  if (!mp && !mc) return null;

  if (mc && M === 'GET' && NR.test(mc[1])) {
    const c = await env.DOSTEP.get('cert:' + mc[1], 'json');
    if (!c) throw new h.Blad(404, 'brak_certyfikatu');
    return h.json({ nr: c.nr, imie: c.imie, kurs: c.kurs, tytul: c.tytul, wideoMin: c.wideoMin, kiedy: c.kiedy, wazny: c.wazny !== false });
  }

  const slug = (mp || mc)[1], prog = PROGRAM[slug];
  if (!prog) throw new h.Blad(404, 'brak_kursu');
  const email = await h.zalogowany(env, req);
  const rek = await h.wczytaj(env, email);
  if (!h.maDostep(rek, slug)) throw new h.Blad(403, 'brak_dostepu');
  const kluczP = `p:${email}:${slug}`;
  const p = { done: {}, quiz: {}, od: null, ...((await env.DOSTEP.get(kluczP, 'json')) || {}) };
  // Certyfikat: kurs płatny — dostęp wystarcza; pozostałe — trzeba mieć płatny dostęp do czegokolwiek
  const uprawniony = h.platne().includes(slug) || h.platnyDostep(rek);
  const certyfikaty = { ...(rek.certyfikaty || {}) };
  // Certyfikat usunięty ręcznie z KV (sprzeciw, Polityka 3.4): konto go nie pokazuje i można wystawić nowy
  if (certyfikaty[slug] && !(await env.DOSTEP.get('cert:' + certyfikaty[slug]))) delete certyfikaty[slug];
  const odpowiedz = () => ({ kurs: slug, done: Object.keys(p.done), quiz: Object.fromEntries(Object.entries(p.quiz).map(([id, q]) => [id, q.dobrze])),
    ...stanKursu(prog, p), prog: PROG, uprawniony, certyfikat: certyfikaty[slug] || null, imie: rek.imie || null });

  if (mp && M === 'GET') return h.json(odpowiedz());

  if (mp && M === 'POST') {
    const b = await h.cialo(req), t = teraz();
    let zmiana = false;
    for (const id of Array.isArray(b.ukonczone) ? b.ukonczone.slice(0, 500) : [])
      if (typeof id === 'string' && prog.lekcje.includes(id) && !p.done[id]) { p.done[id] = t; zmiana = true; }
    for (const [id, odp] of Object.entries(b.quizy && typeof b.quizy === 'object' ? b.quizy : {})) {
      const klucz = prog.quizy[id];
      if (!klucz) continue;
      const dobrze = ocenQuiz(klucz, odp);
      if (dobrze == null) throw new h.Blad(400, 'zle_odpowiedzi');
      if (!p.done[id]) { p.done[id] = t; zmiana = true; }
      if (!p.quiz[id] || dobrze > p.quiz[id].dobrze) { p.quiz[id] = { dobrze, z: klucz.length, kiedy: t }; zmiana = true; }
    }
    if (zmiana) { p.od = p.od || t; await env.DOSTEP.put(kluczP, JSON.stringify(p)); } // KV: zapis tylko przy zmianie
    return h.json(odpowiedz());
  }

  if (mc && M === 'POST') {
    if (certyfikaty[slug]) return h.json({ nr: certyfikaty[slug], adres: h.adresWeryfikacji(env, certyfikaty[slug]) });
    if (!uprawniony) throw new h.Blad(403, 'certyfikat_platny');
    if (!stanKursu(prog, p).ukonczony) throw new h.Blad(409, 'kurs_nieukonczony');
    const imie = okImie((await h.cialo(req)).imie);
    if (!imie) throw new h.Blad(400, 'zle_imie');
    const kiedy = teraz();
    let nr;
    for (let i = 0; i < 5 && !nr; i++) { const x = numer(slug, kiedy); if (!(await env.DOSTEP.get('cert:' + x))) nr = x; }
    if (!nr) throw new h.Blad(500, 'numer');
    await env.DOSTEP.put('cert:' + nr, JSON.stringify({ nr, imie, kurs: slug, tytul: prog.tytul, wideoMin: prog.wideoMin, kiedy, wazny: true }));
    const rek2 = await h.wczytaj(env, email); // świeży odczyt tuż przed zapisem
    rek2.certyfikaty = { ...(rek2.certyfikaty || {}), [slug]: nr };
    rek2.imie = imie;
    await h.zapisz(env, email, rek2);
    const adres = h.adresWeryfikacji(env, nr);
    try {
      await h.wyslij(env, email, `Certyfikat ukończenia: ${prog.tytul}`, [
        `Gratulujemy ukończenia kursu „${prog.tytul}”.`, '',
        `Certyfikat nr ${nr} (wystawiony dla: ${imie}) możesz pobrać i zapisać jako PDF pod adresem:`, adres, '',
        'Pod tym samym adresem każdy, komu podasz numer, sprawdzi, że certyfikat jest prawdziwy.', '',
        'House of EBM · info@houseofebm.com'].join('\n'));
    } catch (e) { console.error('certyfikat e-mail', e.message); }
    return h.json({ nr, adres });
  }
  throw new h.Blad(404, 'brak');
}
