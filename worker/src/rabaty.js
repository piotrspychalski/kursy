// Kursy House of EBM — kody rabatowe. (c) 2026 Piotr Spychalski · kod: MIT
// Kody zakłada właściciel w /admin/ (zakładka „Kody rabatowe”); klient wpisuje kod na stronie przed kasą.
//   POST /api/rabat {kod, produkt}               → podgląd ceny po rabacie (publiczne, limit na IP)
//   GET  /api/admin/rabaty                       → lista kodów
//   POST /api/admin/rabaty {kod, typ, wartosc, produkty, do?, limit?, czas, miesiace?} → nowy kod (+ kupon w Stripe)
//   POST /api/admin/rabaty/wylacz {kod}          → kod przestaje działać (kupon w Stripe usunięty)
// KV: r:<KOD> = {kod, typ: "procent"|"kwota", wartosc (procent 1–100 albo grosze), produkty: [id] ([] = wszystkie),
//     do (unix, koniec dnia) | null, limit | null, uzyte, aktywny, czas: "once"|"repeating"|"forever", miesiace, kupon, utworzono, przez}
// Rabat liczy Stripe z kuponu (discounts w Checkout). Worker sprawdza kod, zanim otworzy kasę: produkt, termin, limit.
// „czas” ma znaczenie tylko przy abonamencie: raz (pierwsza opłata), przez N miesięcy albo na zawsze.
// Użycie liczy przyznaj() w index.js (jeden raz na sesję Checkout, po zapłacie).

const teraz = () => Math.floor(Date.now() / 1000);
export const normKod = k => String(k || '').trim().toUpperCase();
const okKod = k => /^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(k);
const MIN_PLATNOSC = 200; // Stripe: najmniejsza płatność kartą w PLN to 2 zł

export function cenaPoRabacie(r, cena) {
  const zjazd = r.typ === 'procent' ? Math.round(cena * r.wartosc / 100) : r.wartosc;
  return Math.max(0, cena - zjazd);
}
// Opis dla panelu (p = null) albo dla klienta przy konkretnym produkcie: przy abonamencie zawsze mówi, ile opłat obejmuje rabat
export function opisRabatu(r, p = null) {
  const ile = r.typ === 'procent' ? `−${r.wartosc}%` : `−${(r.wartosc / 100).toLocaleString('pl-PL', { maximumFractionDigits: 2 })} zł`;
  if (p && p.rodzaj !== 'abonament') return ile;
  const czas = r.czas === 'forever' ? 'przy każdej opłacie abonamentu' : r.czas === 'repeating' ? `przez pierwsze ${r.miesiace} mies. abonamentu` : 'tylko przy pierwszej opłacie abonamentu';
  if (p) return `${ile} ${czas}${r.czas === 'forever' ? '' : `, potem pełna cena ${(p.cena / 100).toLocaleString('pl-PL', { minimumFractionDigits: p.cena % 100 ? 2 : 0 })} zł`}`;
  return `${ile}${r.produkty.length && !r.produkty.some(id => id.startsWith('abonament:')) ? '' : ` (${czas})`}`;
}

// Kod ważny dla produktu p? Zwraca {r, cena} albo rzuca Blad z kodem błędu dla strony.
export async function sprawdzKod(env, kod, p, Blad) {
  const k = normKod(kod);
  const r = okKod(k) ? await env.DOSTEP.get('r:' + k, 'json') : null;
  if (!r || !r.aktywny) throw new Blad(400, 'kod_nieznany');
  if (r.do && r.do < teraz()) throw new Blad(400, 'kod_wygasl');
  if (r.limit && r.uzyte >= r.limit) throw new Blad(400, 'kod_wyczerpany');
  if (r.produkty.length && !r.produkty.includes(p.id)) throw new Blad(400, 'kod_nie_dotyczy');
  const cena = cenaPoRabacie(r, p.cena);
  // Zakup jednorazowy musi kosztować co najmniej 2 zł (darmowy dostęp nadaje się w /admin/ → „Nadaj dostęp”);
  // abonament może mieć pierwszą opłatę 0 zł (Stripe zbiera kartę na kolejne miesiące).
  if (cena < MIN_PLATNOSC && !(cena === 0 && p.rodzaj === 'abonament')) throw new Blad(400, 'kod_ponizej_minimum');
  return { r, cena };
}

// Checkout: kupon zamiast pola „Kod promocyjny” Stripe (kody zakłada się tylko w /admin/)
export async function rabatWKasie(env, kod, p, dane, Blad) {
  const { r } = await sprawdzKod(env, kod, p, Blad);
  dane.discounts = { 0: { coupon: r.kupon } };
  dane.metadata = { ...dane.metadata, rabat: r.kod };
  if (p.rodzaj === 'abonament') dane.subscription_data = { ...dane.subscription_data, metadata: { ...((dane.subscription_data || {}).metadata || {}), rabat: r.kod } };
}

// Po zapłacie (przyznaj): +1 użycie. Wywoływane raz na sesję, bo przyznaj() kończy wcześniej przy powtórce.
export async function odnotujRabat(env, kod) {
  const k = 'r:' + normKod(kod), r = await env.DOSTEP.get(k, 'json');
  if (!r) return;
  r.uzyte = (r.uzyte || 0) + 1;
  await env.DOSTEP.put(k, JSON.stringify(r));
}

function nowyKod(b, produktyOk, Blad) {
  const kod = normKod(b.kod);
  if (!okKod(kod)) throw new Blad(400, 'zly_kod');
  const typ = b.typ === 'kwota' ? 'kwota' : b.typ === 'procent' ? 'procent' : null;
  if (!typ) throw new Blad(400, 'zly_typ');
  const wartosc = typ === 'procent' ? Math.round(+b.wartosc) : Math.round(+b.wartosc * 100); // kwota w złotych → grosze
  if (!(wartosc > 0) || (typ === 'procent' && wartosc > 100)) throw new Blad(400, 'zla_wartosc');
  const produkty = [...new Set(Array.isArray(b.produkty) ? b.produkty.map(String) : [])];
  if (produkty.some(id => !produktyOk(id))) throw new Blad(400, 'zly_produkt');
  let doKiedy = null;
  if (b.do) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(b.do)), d = m && new Date(Date.UTC(+m[1], m[2] - 1, +m[3], 22, 59, 59)); // 23:59 w Polsce (zima)
    if (!d || `${m[1]}-${m[2]}-${m[3]}` !== new Date(Date.UTC(+m[1], m[2] - 1, +m[3])).toISOString().slice(0, 10) || d <= Date.now()) throw new Blad(400, 'zla_data');
    doKiedy = Math.floor(d / 1000);
  }
  const limit = b.limit ? Math.round(+b.limit) : null;
  if (limit !== null && !(limit > 0)) throw new Blad(400, 'zly_limit');
  const czas = ['once', 'repeating', 'forever'].includes(b.czas) ? b.czas : 'once';
  const miesiace = czas === 'repeating' ? Math.round(+b.miesiace) : null;
  if (czas === 'repeating' && !(miesiace >= 1 && miesiace <= 36)) throw new Blad(400, 'zle_miesiace');
  return { kod, typ, wartosc, produkty, do: doKiedy, limit, uzyte: 0, aktywny: true, czas, miesiace };
}

// h: {Blad, json, cialo, zalogowany, produkt, stripe, limitIP, admini}
export async function obsluzRabaty(req, env, s, M, h) {
  if (s === '/api/rabat' && M === 'POST') {
    await h.limitIP(env, req, 'rabat', 60);
    const b = await h.cialo(req), p = h.produkt(b.produkt);
    if (!p) throw new h.Blad(400, 'zly_produkt');
    const { r, cena } = await sprawdzKod(env, b.kod, p, h.Blad);
    return h.json({ kod: r.kod, opis: opisRabatu(r, p), cena, przed: p.cena, waluta: p.waluta, abonament: p.rodzaj === 'abonament' });
  }
  if (!s.startsWith('/api/admin/rabaty')) return null;
  const ja = await h.zalogowany(env, req);
  if (!h.admini(env).includes(ja)) throw new h.Blad(403, 'nie_admin');

  if (s === '/api/admin/rabaty' && M === 'GET') {
    const lista = [];
    let cursor;
    do {
      const l = await env.DOSTEP.list({ prefix: 'r:', cursor, limit: 1000 });
      lista.push(...(await Promise.all(l.keys.map(k => env.DOSTEP.get(k.name, 'json')))).filter(Boolean));
      cursor = l.list_complete ? null : l.cursor;
    } while (cursor);
    lista.sort((a, b) => (b.utworzono || 0) - (a.utworzono || 0));
    return h.json({ kody: lista.map(r => ({ ...r, opis: opisRabatu(r) })) });
  }
  if (s === '/api/admin/rabaty' && M === 'POST') {
    const r = nowyKod(await h.cialo(req), id => !!h.produkt(id), h.Blad);
    if (await env.DOSTEP.get('r:' + r.kod)) throw new h.Blad(409, 'kod_istnieje');
    const kupon = await h.stripe(env, 'POST', 'coupons', {
      name: r.kod, duration: r.czas, ...(r.czas === 'repeating' ? { duration_in_months: r.miesiace } : {}),
      ...(r.typ === 'procent' ? { percent_off: r.wartosc } : { amount_off: r.wartosc, currency: 'pln' }),
      ...(r.limit ? { max_redemptions: r.limit } : {}), ...(r.do ? { redeem_by: r.do } : {}),
      metadata: { kod: r.kod, zrodlo: 'admin' } });
    const zapis = { ...r, kupon: kupon.id, utworzono: teraz(), przez: ja };
    await env.DOSTEP.put('r:' + r.kod, JSON.stringify(zapis));
    return h.json({ ok: true, kod: { ...zapis, opis: opisRabatu(zapis) } });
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
