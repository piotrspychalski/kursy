// Kursy House of EBM — panel właściciela (strona /admin/). (c) 2026 Piotr Spychalski · kod: MIT
// Dostęp: zalogowany (ta sama sesja co w kursach) i e-mail na liście ADMINI (sekret Workera, adresy po przecinku).
//   GET  /api/admin/uczestnicy              → lista kont: e-mail, daty, kursy z dostępem i jego źródło, kursy z postępem
//   GET  /api/admin/uczestnik?email=        → szczegóły: dostęp, zakupy, postęp w każdym kursie, certyfikaty, zmiany
//   POST /api/admin/dostep {email, kurs, akcja: "nadaj"|"odbierz", do?: "RRRR-MM-DD"} → ręczny dostęp do kursu płatnego
//   POST /api/admin/proby {email, kurs, quiz}  → odblokowanie quizu: zeruje próby (limit LIMIT_PROB na konto, certyfikaty.js)
//   GET  /api/admin/ruch/<ścieżka API>      → statystyki GoatCountera (tylko odczyt /stats/…; klucz GOATCOUNTER_TOKEN)
// Klucze KV: k:<email> = konto (metadane u = założone, o = ostatnie logowanie; zapisuje logowanie w index.js);
// g:<email> = {kursy: {slug: {od, do, przez}}, zmiany: [...]} — dostęp nadany tutaj (do = null: bezterminowo).
// Panel pisze tylko do g:<email> (metadane: {slug: do}), nigdy do u:<email> z zakupami — bez ryzyka nadpisania zakupu.
// Odebranie usuwa tylko dostęp nadany ręcznie — zakupionego nie rusza. Lista czyta metadane z list(), nie każdy rekord.
import { PROGRAM } from './tresc.gen.js';
import { stanKursu, zablokowane, skrotPostepu, zapiszPostep, czasWLekcji, wydanyCertyfikat } from './certyfikaty.js';

const teraz = () => Math.floor(Date.now() / 1000);
const normEmail = e => String(e || '').trim().toLowerCase();
const okEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;
export const admini = env => String(env.ADMINI || '').split(',').map(normEmail).filter(Boolean);
const LIMIT_KLUCZY = 20000;   // na prefiks; powyżej lista mówi „obcięto”
const LIMIT_POSTEPU = 200;    // zapisy postępu p: bez metadanych (sprzed 15.12.2026), jw.
const LIMIT_ODCZYTOW = 300;   // stare rekordy u: bez metadanych czytane pojedynczo (Worker: 1000 operacji KV na zapytanie)

async function klucze(env, prefix) {
  const out = [];
  let cursor, obcieto = false;
  do {
    const r = await env.DOSTEP.list({ prefix, cursor, limit: 1000 });
    out.push(...r.keys);
    cursor = r.list_complete ? null : r.cursor;
    if (cursor && out.length >= LIMIT_KLUCZY) { obcieto = true; break; }
  } while (cursor);
  return { keys: out, obcieto };
}
// Rekord „jak z wczytaj()” z metadanych u: i g: (tylko pola potrzebne do maDostep)
const zeSkrotu = (m, reczne) => ({
  kursy: Object.fromEntries((m.k || []).map(sl => [sl, { od: 1 }])),
  wszystkie: m.w === -1 ? null : { do: m.w || null },
  abonament: m.a ? { status: m.a.s, do: m.a.d, kursy: m.a.k === null ? undefined : m.a.k } : null,
  reczne });
const aktywny = k => !!k && (!k.do || k.do > teraz());
// Stare wpisy (przed 14.12.2026) trzymały ręczny dostęp w u:<email>.kursy ze zrodlo "admin"
const recznyDostep = (rek, slug) => (rek.reczne && rek.reczne[slug]) || (rek.kursy[slug] && rek.kursy[slug].zrodlo === 'admin' ? rek.kursy[slug] : null);

function zrodloDostepu(rek, slug, h) {
  const k = rek.kursy[slug];
  if (aktywny(k) && k.zrodlo !== 'admin') return 'zakup';
  if (aktywny(recznyDostep(rek, slug))) return 'admin';
  if (!h.maDostep(rek, slug)) return null;
  if (h.zLogowaniem().includes(slug) || !h.platne().includes(slug)) return 'bezpłatny';
  if (h.pakietAktywny(rek.wszystkie)) return 'pakiet';
  return h.abonamentDaje(rek.abonament, slug) ? 'abonament' : null;
}

// Pomocnicze z index.js: {Blad, json, cialo, zalogowany, wczytaj, maDostep, kursBazowy, platne, zLogowaniem, pakietAktywny, abonamentDaje, skrot}
export async function obsluzAdmin(req, env, s, M, h) {
  if (!s.startsWith('/api/admin/')) return null;
  const ja = await h.zalogowany(env, req);
  if (!admini(env).includes(ja)) throw new h.Blad(403, 'nie_admin');
  // Wersja językowa (ebm-101-en) to ten sam produkt co kurs bazowy: dostęp pokazujemy i nadajemy raz, na kursie bazowym
  const kursy = [...h.platne(), ...h.zLogowaniem()].filter(sl => h.kursBazowy(sl) === sl);

  if (s === '/api/admin/uczestnicy' && M === 'GET') {
    const [K, U, G, P] = await Promise.all(['k:', 'u:', 'g:', 'p:'].map(p => klucze(env, p)));
    const konta = {}, ja2 = e => (konta[e] = konta[e] || { email: e });
    for (const k of K.keys) { const u = ja2(k.name.slice(2)), m = k.metadata || {}; u.utworzone = m.u || null; u.ostatnio = m.o || null; }
    const reczne = {};
    for (const k of G.keys) { const e = k.name.slice(2); ja2(e); reczne[e] = Object.fromEntries(Object.entries(k.metadata || {}).map(([sl, d]) => [sl, { do: d }])); }
    const zPostepem = {};
    let bezSkrotu = 0;
    await Promise.all(P.keys.map(async k => {
      const [, e, sl] = /^p:(.+):([a-z0-9-]+)$/.exec(k.name) || [], prog = PROGRAM[sl];
      if (!e || !prog) return;
      ja2(e);
      let m = k.metadata && k.metadata.v === 1 ? k.metadata : null;
      if (!m && bezSkrotu++ < LIMIT_POSTEPU) m = skrotPostepu(prog, (await env.DOSTEP.get(k.name, 'json')) || {});
      const lekcji = prog.lekcje.length, quizow = Object.keys(prog.quizy).length;
      (zPostepem[e] = zPostepem[e] || []).push({ kurs: sl, lekcji, quizow, ukonczonych: m ? m.u : null, zaliczonych: m ? m.q : null,
        ukonczony: !!m && m.u >= lekcji && m.q >= quizow, ostatnio: m ? m.o : null });
    }));
    let odczytow = 0, bezDanych = 0;
    for (const k of U.keys) {
      const e = k.name.slice(2), u = ja2(e);
      let rek;
      if (k.metadata && k.metadata.v === 3) rek = zeSkrotu(k.metadata, reczne[e] || {});
      else if (odczytow < LIMIT_ODCZYTOW) { odczytow++; rek = await h.wczytaj(env, e); }
      else { bezDanych++; continue; }
      // Starszy rekord: ten sam skrót co przy zapisie (skrot w index.js), żeby zwroty i testy liczyły się tak samo
      const m = k.metadata && k.metadata.v === 3 ? k.metadata : h.skrot(rek);
      u.rek = rek;
      // Sprzedaż osobno w zł (s) i w euro (se, od cen w euro 24.12.2026); starsze skróty nie mają se, wtedy całość była w zł
      u.zakupow = m.z; u.testowych = m.t; u.kody = m.r; u.wydano = m.s; u.wydanoEur = m.se || 0;
      u.utworzone = u.utworzone || (rek.konto && rek.konto.utworzone) || m.p || null;
      u.ostatnio = u.ostatnio || (rek.konto && rek.konto.ostatnio) || null;
    }
    const lista = Object.values(konta).map(u => {
      const rek = u.rek || { ...zeSkrotu({ w: -1 }, reczne[u.email] || {}) }, dostep = {};
      const postepy = (zPostepem[u.email] || []).sort((a, b) => (b.ostatnio || 0) - (a.ostatnio || 0));
      for (const sl of kursy) { const z = zrodloDostepu(rek, sl, h); if (z && z !== 'bezpłatny') dostep[sl] = z; }
      return { email: u.email, utworzone: u.utworzone || null, ostatnio: u.ostatnio || null, dostep, postepy,
        zakupow: u.zakupow || 0, wydano: u.wydano || 0, wydanoEur: u.wydanoEur || 0, testowych: u.testowych || 0, kody: u.kody || [] };
    });
    const wszystkie = [...new Set([...kursy, ...Object.keys(PROGRAM)])];
    return h.json({ kursy: wszystkie.map(sl => ({ slug: sl, tytul: (PROGRAM[sl] && PROGRAM[sl].tytul) || sl, platny: kursy.includes(sl) && h.platne().includes(sl) })),
      uczestnicy: lista, obcieto: K.obcieto || U.obcieto || G.obcieto || P.obcieto || bezDanych > 0 });
  }

  if (s === '/api/admin/uczestnik' && M === 'GET') {
    const email = normEmail(new URL(req.url).searchParams.get('email'));
    if (!okEmail(email)) throw new h.Blad(400, 'zly_email');
    const [rek, k, u, g] = await Promise.all([h.wczytaj(env, email), env.DOSTEP.getWithMetadata('k:' + email),
      env.DOSTEP.get('u:' + email), env.DOSTEP.get('g:' + email, 'json')]);
    // Unieważnionych i usuniętych certyfikatów karta nie pokazuje, tak jak konto uczestnika
    const certyfikaty = {};
    for (const [sl, nr] of Object.entries(rek.certyfikaty || {})) if (await wydanyCertyfikat(env, nr)) certyfikaty[sl] = nr;
    const postep = {};
    for (const sl of Object.keys(PROGRAM)) {
      const p = await env.DOSTEP.get(`p:${email}:${sl}`, 'json');
      if (p) postep[sl] = { ...stanKursu(PROGRAM[sl], { done: {}, quiz: {}, ...p }), od: p.od || null, proby: p.proby || {},
        zablokowane: zablokowane(PROGRAM[sl], { done: {}, quiz: {}, ...p }),
        // Ile razy admin odblokował każdy quiz (pierwsze odblokowanie przysługuje zawsze, Regulamin § 8)
        odblokowania: ((g && g.zmiany) || []).filter(z => z.akcja === 'odblokuj_quiz' && z.kurs === sl).reduce((a, z) => ({ ...a, [z.quiz]: (a[z.quiz] || 0) + 1 }), {}),
        ostatnio: skrotPostepu(PROGRAM[sl], p).o, tytul: PROGRAM[sl].tytul, certyfikat: certyfikaty[PROGRAM[sl].baza || sl] || null, quizow: Object.keys(PROGRAM[sl].quizy).length,
        lista: PROGRAM[sl].lekcje.map(id => ({ id, tytul: (PROGRAM[sl].tytuly || {})[id] || id, kiedy: (p.done || {})[id] || null, czas: czasWLekcji(p, id, teraz()),
          quiz: PROGRAM[sl].quizy[id] ? { z: PROGRAM[sl].quizy[id].length, dobrze: p.quiz && p.quiz[id] ? p.quiz[id].dobrze : null, proby: (p.proby || {})[id] || 0 } : null })) };
    }
    const dostep = {};
    for (const sl of kursy) dostep[sl] = { zrodlo: zrodloDostepu(rek, sl, h), reczny: recznyDostep(rek, sl) };
    const km = (k && k.metadata) || {};
    const konto = km.u || rek.konto ? { utworzone: km.u || (rek.konto && rek.konto.utworzone) || null, ostatnio: km.o || (rek.konto && rek.konto.ostatnio) || null } : null;
    return h.json({ email, istnieje: !!(k && k.value !== null) || !!u || !!g, konto, dostep, postep,
      zakupy: Object.entries(rek.zakupy || {}).map(([id, z]) => ({ id, ...z, test: /^cs_test_/.test(id) })).sort((a, b) => b.kiedy - a.kiedy),
      wszystkie: rek.wszystkie, abonament: rek.abonament, konsultacje: rek.konsultacje, certyfikaty,
      zgody: rek.zgody || {}, zmiany: [...((g && g.zmiany) || []), ...(rek.zmiany || [])].sort((a, b) => b.kiedy - a.kiedy).slice(0, 50) });
  }

  if (s === '/api/admin/dostep' && M === 'POST') {
    // Wersja językowa (np. ebm-201-en) to ten sam produkt: nadanie i odebranie zapisujemy na kursie bazowym (ebm-201)
    const b = await h.cialo(req), email = normEmail(b.email), slug = h.kursBazowy(String(b.kurs || ''));
    if (!okEmail(email)) throw new h.Blad(400, 'zly_email');
    if (!h.platne().includes(slug)) throw new h.Blad(400, 'zly_kurs');
    const [rek, gStary] = await Promise.all([h.wczytaj(env, email), env.DOSTEP.get('g:' + email, 'json')]);
    const g = { kursy: {}, zmiany: [], ...(gStary || {}) }, t = teraz();
    const kupiony = rek.kursy[slug] && rek.kursy[slug].zrodlo !== 'admin';
    if (b.akcja === 'nadaj') {
      let doKiedy = null;
      if (b.do) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(b.do)), d = m && new Date(Date.UTC(+m[1], m[2] - 1, +m[3], 23, 59, 59));
        if (!d || d.toISOString().slice(0, 10) !== b.do || d <= Date.now()) throw new h.Blad(400, 'zla_data');
        doKiedy = Math.floor(d / 1000);
      }
      if (kupiony) throw new h.Blad(409, 'kupiony');
      const stary = recznyDostep(rek, slug);
      g.kursy[slug] = { od: (stary && stary.od) || t, do: doKiedy, przez: ja };
    } else if (b.akcja === 'odbierz') {
      const legacy = rek.kursy[slug] && rek.kursy[slug].zrodlo === 'admin';
      if (!g.kursy[slug] && !legacy) throw new h.Blad(409, 'nie_reczny');
      delete g.kursy[slug];
      if (legacy) { // stary zapis w u: — usuwany świeżo przeczytanym rekordem, tylko to jedno pole
        const u = await env.DOSTEP.getWithMetadata('u:' + email, 'json');
        if (u.value && u.value.kursy && u.value.kursy[slug] && u.value.kursy[slug].zrodlo === 'admin') {
          delete u.value.kursy[slug];
          await env.DOSTEP.put('u:' + email, JSON.stringify(u.value), u.metadata ? { metadata: { ...u.metadata, k: (u.metadata.k || []).filter(x => x !== slug) } } : undefined);
        }
      }
    } else throw new h.Blad(400, 'zla_akcja');
    g.zmiany = [...g.zmiany, { kiedy: t, kto: ja, akcja: b.akcja, kurs: slug, do: (g.kursy[slug] && g.kursy[slug].do) || null }].slice(-200);
    await env.DOSTEP.put('g:' + email, JSON.stringify(g), { metadata: Object.fromEntries(Object.entries(g.kursy).map(([sl, x]) => [sl, x.do || 0])) });
    return h.json({ ok: true, dostep: g.kursy[slug] || null });
  }

  if (s === '/api/admin/proby' && M === 'POST') {
    const b = await h.cialo(req), email = normEmail(b.email), slug = String(b.kurs || ''), quiz = String(b.quiz || '');
    if (!okEmail(email)) throw new h.Blad(400, 'zly_email');
    if (!PROGRAM[slug] || !PROGRAM[slug].quizy[quiz]) throw new h.Blad(400, 'zly_quiz');
    const klucz = `p:${email}:${slug}`, p = await env.DOSTEP.get(klucz, 'json');
    if (!p || !p.proby || !p.proby[quiz]) throw new h.Blad(409, 'brak_prob');
    const bylo = p.proby[quiz];
    delete p.proby[quiz];
    await zapiszPostep(env, klucz, PROGRAM[slug], p);
    // Historia osoby jak przy dostępie: g:<email>.zmiany (metadane g: bez zmian — tylko ręczny dostęp)
    const g = { kursy: {}, zmiany: [], ...((await env.DOSTEP.get('g:' + email, 'json')) || {}) };
    g.zmiany = [...g.zmiany, { kiedy: teraz(), kto: ja, akcja: 'odblokuj_quiz', kurs: slug, quiz, bylo }].slice(-200);
    await env.DOSTEP.put('g:' + email, JSON.stringify(g), { metadata: Object.fromEntries(Object.entries(g.kursy).map(([sl, x]) => [sl, x.do || 0])) });
    return h.json({ ok: true });
  }

  const mr = /^\/api\/admin\/ruch(\/stats\/[a-z]+(?:\/[\w.-]+)?)$/.exec(s);
  if (mr && M === 'GET') {
    if (!env.GOATCOUNTER_TOKEN) throw new h.Blad(503, 'brak_goatcountera');
    const u = new URL(`https://${env.GOATCOUNTER_SITE || 'houseofebm'}.goatcounter.com/api/v0${mr[1]}`);
    u.search = new URL(req.url).search;
    const r = await fetch(u, { headers: { Authorization: 'Bearer ' + env.GOATCOUNTER_TOKEN, 'Content-Type': 'application/json' } });
    // 401/403 z GoatCountera to zły klucz Workera, nie wylogowanie admina (panel na 401 kasuje sesję)
    if (r.status === 401 || r.status === 403) throw new h.Blad(502, 'goatcounter_klucz');
    return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  throw new h.Blad(404, 'brak');
}
