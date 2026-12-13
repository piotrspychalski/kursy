// Kursy House of EBM — panel właściciela (strona /admin/). (c) 2026 Piotr Spychalski · kod: MIT
// Dostęp: zalogowany (ta sama sesja co w kursach) i e-mail na liście ADMINI (sekret Workera, adresy po przecinku).
//   GET  /api/admin/uczestnicy              → lista kont: e-mail, daty, kursy z dostępem i jego źródło, kursy z postępem
//   GET  /api/admin/uczestnik?email=        → szczegóły: dostęp, zakupy, postęp w każdym kursie, certyfikaty, zmiany
//   POST /api/admin/dostep {email, kurs, akcja: "nadaj"|"odbierz", do?: "RRRR-MM-DD"} → ręczny dostęp do kursu płatnego
//   GET  /api/admin/ruch/<ścieżka API>      → statystyki GoatCountera (tylko odczyt /stats/…; klucz GOATCOUNTER_TOKEN)
// Ręczny dostęp: u:<email>.kursy[slug] = {od, zrodlo: "admin", przez, do} (do = null: bezterminowo). Każda zmiana
// trafia do u:<email>.zmiany (kto, kiedy, co). Odebranie usuwa tylko dostęp nadany ręcznie — zakupionego nie rusza.
import { PROGRAM } from './tresc.gen.js';
import { stanKursu } from './certyfikaty.js';

const teraz = () => Math.floor(Date.now() / 1000);
const normEmail = e => String(e || '').trim().toLowerCase();
const okEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;
export const admini = env => String(env.ADMINI || '').split(',').map(normEmail).filter(Boolean);

async function wszystkieKlucze(env, prefix, limit = 5000) {
  const out = [];
  let cursor;
  do {
    const r = await env.DOSTEP.list({ prefix, cursor, limit: 1000 });
    for (const k of r.keys) out.push(k.name);
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor && out.length < limit);
  return out;
}

const zrodloDostepu = (rek, slug, h) => {
  const k = rek.kursy[slug];
  if (k && (!k.do || k.do > teraz())) return k.zrodlo === 'admin' ? 'admin' : 'zakup';
  if (!h.maDostep(rek, slug)) return null;
  if (h.zLogowaniem().includes(slug) || !h.platne().includes(slug)) return 'bezpłatny';
  return rek.abonament && rek.abonament.status ? 'abonament' : 'pakiet';
};

// Pomocnicze z index.js: {Blad, json, cialo, zalogowany, wczytaj, zapisz, maDostep, platne, zLogowaniem}
export async function obsluzAdmin(req, env, s, M, h) {
  if (!s.startsWith('/api/admin/')) return null;
  const ja = await h.zalogowany(env, req);
  if (!admini(env).includes(ja)) throw new h.Blad(403, 'nie_admin');
  const kursy = [...h.platne(), ...h.zLogowaniem()];

  if (s === '/api/admin/uczestnicy' && M === 'GET') {
    const [konta, postepy] = await Promise.all([wszystkieKlucze(env, 'u:'), wszystkieKlucze(env, 'p:')]);
    const zPostepem = {};
    for (const k of postepy) { const [, email, slug] = /^p:(.+):([a-z0-9-]+)$/.exec(k) || []; if (email) (zPostepem[email] = zPostepem[email] || []).push(slug); }
    const lista = await Promise.all(konta.map(async k => {
      const email = k.slice(2), rek = await h.wczytaj(env, email);
      const dostep = {};
      for (const sl of kursy) { const z = zrodloDostepu(rek, sl, h); if (z && z !== 'bezpłatny') dostep[sl] = z; }
      const zakupy = Object.values(rek.zakupy || {});
      return { email, utworzone: (rek.konto && rek.konto.utworzone) || Math.min(...zakupy.map(z => z.kiedy), Infinity) || null,
        ostatnio: (rek.konto && rek.konto.ostatnio) || null, dostep, postep: zPostepem[email] || [],
        zakupow: zakupy.length, wydano: zakupy.reduce((a, z) => a + (z.kwota || 0), 0), certyfikaty: Object.keys(rek.certyfikaty || {}) };
    }));
    for (const u of lista) if (u.utworzone === Infinity) u.utworzone = null;
    const wszystkie = [...new Set([...kursy, ...Object.keys(PROGRAM)])];
    return h.json({ kursy: wszystkie.map(sl => ({ slug: sl, tytul: (PROGRAM[sl] && PROGRAM[sl].tytul) || sl, platny: h.platne().includes(sl) })), uczestnicy: lista });
  }

  if (s === '/api/admin/uczestnik' && M === 'GET') {
    const email = normEmail(new URL(req.url).searchParams.get('email'));
    if (!okEmail(email)) throw new h.Blad(400, 'zly_email');
    const rek = await h.wczytaj(env, email);
    const postep = {};
    for (const sl of Object.keys(PROGRAM)) {
      const p = await env.DOSTEP.get(`p:${email}:${sl}`, 'json');
      if (p) postep[sl] = { ...stanKursu(PROGRAM[sl], { done: {}, quiz: {}, ...p }), od: p.od || null,
        ostatnio: Math.max(0, ...Object.values(p.done || {})) || null, tytul: PROGRAM[sl].tytul };
    }
    const dostep = {};
    for (const sl of kursy) dostep[sl] = { zrodlo: zrodloDostepu(rek, sl, h), reczny: rek.kursy[sl] && rek.kursy[sl].zrodlo === 'admin' ? rek.kursy[sl] : null };
    return h.json({ email, istnieje: !!(await env.DOSTEP.get('u:' + email)), konto: rek.konto || null, dostep, postep,
      zakupy: Object.entries(rek.zakupy || {}).map(([id, z]) => ({ id, ...z })).sort((a, b) => b.kiedy - a.kiedy),
      wszystkie: rek.wszystkie, abonament: rek.abonament, konsultacje: rek.konsultacje, certyfikaty: rek.certyfikaty || {},
      zgody: rek.zgody || {}, zmiany: (rek.zmiany || []).slice(-50).reverse() });
  }

  if (s === '/api/admin/dostep' && M === 'POST') {
    const b = await h.cialo(req), email = normEmail(b.email), slug = String(b.kurs || '');
    if (!okEmail(email)) throw new h.Blad(400, 'zly_email');
    if (!h.platne().includes(slug)) throw new h.Blad(400, 'zly_kurs');
    const rek = await h.wczytaj(env, email), t = teraz();
    if (b.akcja === 'nadaj') {
      let doKiedy = null;
      if (b.do) { const d = Date.parse(String(b.do) + 'T23:59:59Z'); if (!(d > Date.now())) throw new h.Blad(400, 'zla_data'); doKiedy = Math.floor(d / 1000); }
      const obecny = rek.kursy[slug];
      if (obecny && obecny.zrodlo !== 'admin' && !obecny.do) throw new h.Blad(409, 'kupiony');
      rek.kursy[slug] = { od: (obecny && obecny.od) || t, zrodlo: 'admin', przez: ja, do: doKiedy };
    } else if (b.akcja === 'odbierz') {
      if (!rek.kursy[slug] || rek.kursy[slug].zrodlo !== 'admin') throw new h.Blad(409, 'nie_reczny');
      delete rek.kursy[slug];
    } else throw new h.Blad(400, 'zla_akcja');
    rek.konto = rek.konto || { utworzone: t, ostatnio: null };
    rek.zmiany = [...(rek.zmiany || []), { kiedy: t, kto: ja, akcja: b.akcja, kurs: slug, do: (rek.kursy[slug] && rek.kursy[slug].do) || null }].slice(-200);
    await h.zapisz(env, email, rek);
    return h.json({ ok: true, dostep: rek.kursy[slug] || null });
  }

  const mr = /^\/api\/admin\/ruch(\/stats\/[a-z]+(?:\/[\w.-]+)?)$/.exec(s);
  if (mr && M === 'GET') {
    if (!env.GOATCOUNTER_TOKEN) throw new h.Blad(503, 'brak_goatcountera');
    const u = new URL(`https://${env.GOATCOUNTER_SITE || 'houseofebm'}.goatcounter.com/api/v0${mr[1]}`);
    u.search = new URL(req.url).search;
    const r = await fetch(u, { headers: { Authorization: 'Bearer ' + env.GOATCOUNTER_TOKEN, 'Content-Type': 'application/json' } });
    return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  throw new h.Blad(404, 'brak');
}
