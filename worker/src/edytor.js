// Kursy House of EBM — poprawki lekcji z przeglądarki i kursy robocze (tylko e-maile z sekretu ADMINI). (c) 2026 Piotr Spychalski · kod: MIT
//   GET  /api/admin/szkice                      → lista kursów roboczych [{slug: "szkic-<kurs>", title, lang, chapters, lessons, kiedy}]
//   GET  /api/admin/szkic/<kurs>                → cały kurs roboczy: program, teksty, quizy z kluczami, podpisane pliki i filmy
//   GET  /api/admin/poprawki/<kurs>             → propozycje zmian zapisane w kursie {lekcje: {<id>: {…}}}
//   POST /api/admin/poprawki/<kurs>/<lekcja> {zmiany, wiadomosc, kiedy} → zastępuje propozycje lekcji (puste: usuwa je)
// <kurs> to slug opublikowanego kursu albo "szkic-<kurs>". Zapis nigdy nie zmienia kursu: propozycje wprowadza do plików
// rozmowa kursu (skill poprawki-kursu), a publikacja idzie przez PR.
// Klucze KV: szkic:<kurs> = kurs roboczy (wgrywa skrypt skilla; pliki: plik:szkic-<kurs>/img|pliki/<nazwa>);
// popr:<kurs>:<lekcja> = {kurs, lekcja, kiedy, zmiany: [{nr, przed, po}], wiadomosc}. „przed” i „po” to HTML bloku lekcji ze
// ścieżkami obrazków jak w course.json; po = "" to usunięty blok, nr = -1 tekst przed pierwszym blokiem.
// Gwiazdka w tekście („*skróć to”) oznacza wiadomość do Claude, nie treść lekcji; rozpoznaje ją skrypt skilla i odtwarzacz.
import { PROGRAM } from './tresc.gen.js';

const MAX_ZMIAN = 400, MAX_ZNAKOW = 600000;
const szkicowy = kurs => (/^szkic-([a-z0-9-]+)$/.exec(kurs) || [])[1] || null;

// h: {Blad, json, cialo, zalogowany, admini, adresPliku, podpisBunny}
export async function obsluzEdytor(req, env, s, M, h, baza) {
  const m = /^\/api\/admin\/(szkice|szkic|poprawki)(?:\/([a-z0-9-]+))?(?:\/([\w-]{1,40}))?$/.exec(s);
  if (!m) return null;
  const ja = await h.zalogowany(env, req);
  if (!h.admini(env).includes(ja)) throw new h.Blad(403, 'nie_admin');
  const [, co, kurs, lekcja] = m;

  if (co === 'szkice' && !kurs && M === 'GET') {
    const { keys } = await env.DOSTEP.list({ prefix: 'szkic:' });
    return h.json({ szkice: keys.map(k => ({ slug: 'szkic-' + k.name.slice(6), ...(k.metadata || {}) })) });
  }

  if (co === 'szkic' && kurs && !lekcja && M === 'GET') {
    const c = await env.DOSTEP.get('szkic:' + kurs, 'json');
    if (!c) throw new h.Blad(404, 'brak_kursu');
    const wygasa = Math.floor(Date.now() / 1000) + 6 * 3600, slug = 'szkic-' + kurs, media = {};
    for (const [id, v] of Object.entries(c.wideo || {})) if (v.bunny)
      media[id] = env.BUNNY_TOKEN_KEY ? { bunny: v.bunny, token: await h.podpisBunny(env, v.bunny, wygasa), expires: wygasa } : { bunny: v.bunny };
    for (const l of c.chapters.flatMap(ch => ch.lessons)) {
      if (l.html) for (const n of new Set([...l.html.matchAll(/src="img\/([^"]+)"/g)].map(x => x[1])))
        l.html = l.html.split(`src="img/${n}"`).join(`src="${await h.adresPliku(env, baza, `${slug}/img/${n}`, wygasa)}"`);
      if (l.files) for (const f of l.files) f.url = await h.adresPliku(env, baza, `${slug}/pliki/${f.file}`, wygasa);
    }
    const { wideo, pliki, ...reszta } = c;
    return h.json({ ...reszta, slug, media, wygasa });
  }

  if (co === 'poprawki' && kurs) {
    const sz = szkicowy(kurs);
    if (!(sz ? (await env.DOSTEP.list({ prefix: 'szkic:' + sz })).keys.some(k => k.name === 'szkic:' + sz) : Object.prototype.hasOwnProperty.call(PROGRAM, kurs))) throw new h.Blad(404, 'brak_kursu');
    if (!lekcja && M === 'GET') {
      const { keys } = await env.DOSTEP.list({ prefix: `popr:${kurs}:` });
      const rek = await Promise.all(keys.map(k => env.DOSTEP.get(k.name, 'json')));
      return h.json({ lekcje: Object.fromEntries(rek.filter(Boolean).map(r => [r.lekcja, r])) });
    }
    if (lekcja && M === 'POST') {
      const b = await h.cialo(req), klucz = `popr:${kurs}:${lekcja}`;
      const wiadomosc = String(b.wiadomosc == null ? '' : b.wiadomosc).trim();
      const zmiany = Array.isArray(b.zmiany) ? b.zmiany : [];
      if (zmiany.length > MAX_ZMIAN || !zmiany.every(z => z && Number.isInteger(z.nr) && z.nr >= -1 && typeof z.przed === 'string' && typeof z.po === 'string')) throw new h.Blad(400, 'zle_zmiany');
      const r = { kurs, lekcja, kiedy: Date.now(), zmiany: zmiany.map(({ nr, przed, po }) => ({ nr, przed, po })), wiadomosc };
      const tekst = JSON.stringify(r);
      if (tekst.length > MAX_ZNAKOW) throw new h.Blad(413, 'za_duzo');
      // Ktoś (druga karta, telefon) zapisał tę lekcję po jej otwarciu: nie nadpisujemy bez pytania
      const byl = await env.DOSTEP.get(klucz, 'json');
      if (byl && byl.kiedy !== b.kiedy && !b.nadpisz) throw new h.Blad(409, 'nowsza_wersja');
      if (!r.zmiany.length && !wiadomosc) { await env.DOSTEP.delete(klucz); return h.json({ ok: true, rekord: null }); }
      await env.DOSTEP.put(klucz, tekst);
      return h.json({ ok: true, rekord: r });
    }
  }
  throw new h.Blad(404, 'brak');
}
