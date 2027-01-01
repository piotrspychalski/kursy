// Testy warstwy dostępu (Cloudflare Worker) w Node, bez sieci: Stripe, Resend, Google, KV i R2 są atrapami.
// Użycie: node worker/tests/worker.js   (najpierw generuje src/tresc.gen.js z content/)
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { webcrypto as wc } from 'node:crypto';

import os from 'node:os';
const W = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Worker z przykładowym płatnym kursem (tests/fixture), niezależnie od prawdziwego cennika i prywatnego repo
const FX = path.join(W, 'tests', 'fixture'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kursy-worker-'));
for (const f of ['index.js', 'certyfikaty.js', 'admin.js', 'rabaty.js', 'najnizsza.js', 'recenzje.js', 'recenzje-thinkific.js', 'edytor.js']) fs.copyFileSync(path.join(W, 'src', f), path.join(TMP, f));
execFileSync('node', [path.join(W, 'tools', 'tresc.cjs')], { stdio: 'ignore', env: { ...process.env, TRESC: FX, PRODUKTY: path.join(FX, 'produkty.json'), TRESC_WYJSCIE: TMP } });
const PRODUKTY = JSON.parse(fs.readFileSync(path.join(FX, 'produkty.json'), 'utf8'));
const { default: worker, podpisz, sprawdzToken, sprawdzPodpisStripe, sprawdzGoogle, maDostep, produkt, doOdstapienia, trescPotwierdzenia, trescOdstapienia, trescFaktury, skrot } = await import(path.join(TMP, 'index.js'));
const TRESC_GEN = await import(path.join(TMP, 'tresc.gen.js')), TRESC = TRESC_GEN.default;
const PLIKI_R2 = fs.readFileSync(path.join(TMP, 'pliki.txt'), 'utf8').trim().split('\n').map(x => x.split('\t')[1]);
const KURS = 'test-platny';

const log = console.log; console.log = (...a) => { if (!/^(link logowania|potwierdzenie zakupu)/.test(String(a[0]))) log(...a); };
let ok = 0;
const testy = [];
const test = (nazwa, f) => testy.push([nazwa, f]);

test('wersja językowa: dostęp z kursu bazowego, bez własnego produktu; wersja bez treści pominięta', () => {
  const W2 = 'test-platny-en', pusty = { kursy: {}, wszystkie: null, abonament: null };
  assert.equal(TRESC_GEN.PRODUKTY.wersje[W2], KURS);
  assert.ok(!('test-brak-en' in TRESC_GEN.PRODUKTY.wersje) && !TRESC_GEN.PRODUKTY.platne.includes('test-brak-en'));
  assert.ok(TRESC_GEN.PRODUKTY.platne.includes(W2) && TRESC[W2]);
  assert.ok(!maDostep(null, W2) && !maDostep(pusty, W2));
  assert.ok(maDostep({ ...pusty, kursy: { [KURS]: { od: 1, zrodlo: 'cs_x' } } }, W2));
  assert.ok(maDostep({ ...pusty, reczne: { [KURS]: { od: 1 } } }, W2));
  assert.ok(maDostep({ ...pusty, wszystkie: { od: 1, do: null } }, W2));
  assert.ok(maDostep({ ...pusty, abonament: { status: 'active', do: teraz() + 86400, kursy: [KURS] } }, W2));
  assert.equal(produkt('kurs:' + W2), null);
});
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const teraz = () => Math.floor(Date.now() / 1000);

// ── atrapy
function kv() {
  const m = new Map(), meta = new Map();
  return { m, async get(k, typ) { const v = m.get(k); return v == null ? null : typ === 'json' ? JSON.parse(v) : typ === 'arrayBuffer' ? new TextEncoder().encode(v).buffer : v; }, async put(k, v, op) { m.set(k, v); if (op && op.metadata) meta.set(k, op.metadata); else meta.delete(k); }, async delete(k) { m.delete(k); meta.delete(k); },
    async getWithMetadata(k, typ) { const v = m.get(k); return { value: v == null ? null : typ === 'json' ? JSON.parse(v) : v, metadata: meta.get(k) || null }; },
    async list({ prefix = '' } = {}) { return { keys: [...m.keys()].filter(k => k.startsWith(prefix)).sort().map(name => meta.has(name) ? { name, metadata: meta.get(name) } : { name }), list_complete: true }; } };
}
function r2(pliki) { return { async get(k) { return pliki[k] ? { body: pliki[k] } : null; } }; }
const SITE = 'https://houseofebm.com';
const srodowisko = (extra = {}) => ({ SITE: `${SITE},http://localhost:8748`, SEKRET: 'sekret-testowy', STRIPE_KEY: 'sk_live_x', SPRZEDAZ: 'wlaczona', STRIPE_WHSEC: 'whsec_test', DEV: '1',
  DOSTEP: kv(), BUNNY_TOKEN_KEY: 'bunny-klucz', GOOGLE_CLIENT_ID: 'klient.apps.googleusercontent.com', ...extra });

// Stripe: zapis żądań, odpowiedzi z kolejki według ścieżki
let zadania = [], stripeOdp = {};
globalThis.fetch = async (u, o = {}) => {
  u = String(u);
  zadania.push({ u, o });
  if (u.startsWith('https://api.stripe.com/v1/')) {
    const s = u.slice('https://api.stripe.com/v1/'.length).split('?')[0];
    // Aktualizacja klienta (preferred_locales) domyślnie się udaje; cus_brak — klient nieistniejący (błąd Stripe)
    const d = typeof stripeOdp[s] === 'function' ? stripeOdp[s](o) : stripeOdp[s] || (/^customers\/cus_(?!brak)\w+$/.test(s) ? { id: s.slice(10) } : undefined);
    return new Response(JSON.stringify(d || { error: { message: 'brak atrapy ' + s } }), { status: d ? 200 : 404 });
  }
  if (u === 'https://api.resend.com/emails') return new Response('{"id":"x"}', { status: 200 });
  throw new Error('nieoczekiwany fetch ' + u);
};

// Logowanie i zakup wymagają akceptacji Regulaminu: testy dodają aktualną wersję, chyba że ciało ma własne pole „regulamin”
const zRegulaminem = (sciezka, c) => c && typeof c === 'object' && !('regulamin' in c) && /^\/api\/(zaloguj(\/google)?|kup)$/.test(sciezka) ? { ...c, regulamin: '2026-12-13' } : c;
const zapytanie = (env, metoda, sciezka, cialo, nagl = {}) => (cialo = zRegulaminem(sciezka, cialo), worker.fetch(new Request('https://kursy-dostep.test' + sciezka, {
  method: metoda, headers: { Origin: SITE, 'Content-Type': 'application/json', ...nagl }, body: cialo == null ? undefined : typeof cialo === 'string' ? cialo : JSON.stringify(cialo) }), env));
const zJson = async r => ({ status: r.status, d: await r.json(), r });
const bearer = s => ({ Authorization: 'Bearer ' + s });

async function zaloguj(env, email) {
  const { d } = await zJson(await zapytanie(env, 'POST', '/api/zaloguj', { email, wroc: SITE + '/kursy/', hash: '#/test-platny' }));
  const t = new URL(d.link).searchParams.get('zaloguj');
  return (await zJson(await zapytanie(env, 'POST', '/api/zaloguj/link', { t }))).d;
}
async function podpisStripe(sekret, cialo, t = teraz()) {
  const k = await wc.subtle.importKey('raw', enc.encode(sekret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `t=${t},v1=${hex(await wc.subtle.sign('HMAC', k, enc.encode(`${t}.${cialo}`)))}`;
}
const sesjaCheckout = (o = {}) => ({ id: 'cs_test_abc', object: 'checkout.session', status: 'complete', payment_status: 'paid', created: teraz(),
  customer: 'cus_1', customer_details: { email: 'Kursant@Example.com' }, metadata: { produkt: 'kurs:test-platny' }, subscription: null, ...o });

// ── testy
test('cennik: produkty.json pasuje do treści i do formatu buildu', () => {
  assert.ok(Array.isArray(PRODUKTY.platne) && PRODUKTY.platne.length);
  for (const s of PRODUKTY.platne) { assert.ok(PRODUKTY.produkty[s] && PRODUKTY.produkty[s].cena > 0, `cena ${s}`); assert.ok(TRESC[s], `treść ${s}`); }
  assert.equal(produkt('kurs:test-platny').cena, PRODUKTY.produkty[KURS].cena);
  assert.equal(produkt('kurs:nie-ma'), null);
  assert.equal(produkt('kurs:__proto__'), null);
  assert.equal(produkt('abonament:miesiac').interwal, 'month');
});

test('treść: lekcje z podglądu nie trafiają do Workera, filmy wplecione należą do lekcji', () => {
  for (const s of PRODUKTY.platne) for (const id of PRODUKTY.podglad[s] || []) assert.ok(!TRESC[s].lekcje[id], `podgląd ${id} w płatnej treści`);
  const t = TRESC[KURS];
  assert.deepEqual(Object.keys(t.lekcje).sort(), ['01-02', '01-03', '02-01']);
  assert.deepEqual(t.wideo, { '02-01': 'guid-platny', '02-01-w1': 'guid-wplecione' });
  assert.ok(t.lekcje['01-03'].quiz && t.lekcje['01-02'].files);
  assert.deepEqual(PLIKI_R2.sort(), ['test-platny/img/a.png', 'test-platny/pliki/notatki.pdf']);
  for (const id of Object.keys(t.wideo)) assert.ok(t.lekcje[id.replace(/-w\d+$/, '')], `film ${id} bez lekcji`);
});

test('prawdziwy cennik (worker/produkty.json): format wspólny z build.js', () => {
  const P = JSON.parse(fs.readFileSync(path.join(W, 'produkty.json'), 'utf8'));
  assert.ok(Array.isArray(P.platne) && P.podglad && P.produkty, 'platne, podglad, produkty');
  // Wyjątek tylko jawny: kurs z „bezSprzedazy” jest w „platne”, ale nie ma ceny ani historii cen (dostęp z Pakietu, Abonamentu albo od admina)
  const bez = P.bezSprzedazy || [];
  assert.ok(Array.isArray(bez) && bez.every(s => P.platne.includes(s)), 'bezSprzedazy: tylko kursy z „platne”');
  for (const s of P.platne) assert.ok((bez.includes(s) ? !P.produkty[s] : P.produkty[s] && P.produkty[s].cena > 0) && Array.isArray(P.podglad[s] || []), bez.includes(s) ? `${s} jest w „bezSprzedazy”, a ma wpis w „produkty”` : `cena i podgląd ${s}`);
  for (const [k, a] of Object.entries(P.abonamenty || {})) assert.ok(['month', 'year'].includes(a.interwal) && a.cena > 0, `abonament ${k}`);
  for (const [k, a] of Object.entries(P.pakiety || {})) assert.ok(a.cena > 0, `pakiet ${k}`);
  for (const [k, a] of [...Object.entries(P.pakiety || {}), ...Object.entries(P.abonamenty || {})])
    if (a.kursy) assert.ok(Array.isArray(a.kursy) && a.kursy.length && a.kursy.every(s => P.platne.includes(s)), `${k}: kursy tylko z „platne”`);
  for (const [k, u] of Object.entries(P.uslugi || {})) assert.ok(u.cena > 0 && u.konsultacje > 0, `usługa ${k}: cena i liczba konsultacji`);
  for (const s of P.logowanie || []) assert.ok(!P.platne.includes(s), `${s} i w platne, i w logowanie`);
  // Historia cen każdego produktu (najniższa cena z 30 dni): rosnące daty, ostatni wpis = obecna cena
  for (const [rodzaj, z] of [['kurs', P.produkty], ['pakiet', P.pakiety], ['abonament', P.abonamenty], ['usluga', P.uslugi]])
    for (const [k, x] of Object.entries(z || {})) {
      const h = (P.historiaCen || {})[`${rodzaj}:${k}`];
      assert.ok(Array.isArray(h) && h.length, `historiaCen: brak ${rodzaj}:${k}`);
      for (const w of h) assert.ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+0[12]:00$/.test(w.od) && w.cena > 0, `historiaCen ${k}: ${JSON.stringify(w)}`);
      for (let i = 1; i < h.length; i++) assert.ok(Date.parse(h[i].od) > Date.parse(h[i - 1].od), `historiaCen ${k}: kolejność dat`);
      assert.equal(h[h.length - 1].cena, x.cena, `historiaCen ${rodzaj}:${k}: ostatni wpis różni się od ceny; dopisz nową cenę z datą`);
    }
  // Ceny w euro: liczby całkowite w centach; po włączeniu (cenyEUR: true) każda cena w EUR ma historię, ostatni wpis = cena
  assert.equal(typeof (P.cenyEUR ?? false), 'boolean', 'cenyEUR: true albo false');
  for (const [rodzaj, z] of [['kurs', P.produkty], ['pakiet', P.pakiety], ['abonament', P.abonamenty], ['usluga', P.uslugi]])
    for (const [k, x] of Object.entries(z || {})) {
      if (x.cena_eur == null) continue;
      assert.ok(Number.isInteger(x.cena_eur) && x.cena_eur >= 50, `${rodzaj}:${k}: cena_eur w centach, co najmniej 0,50 €`);
      const h = (P.historiaCenEur || {})[`${rodzaj}:${k}`];
      if (P.cenyEUR === true) assert.ok(Array.isArray(h) && h.length && h[h.length - 1].cena === x.cena_eur, `historiaCenEur ${rodzaj}:${k}: dopisz start sprzedaży w EUR (data i cena)`);
      for (const w of h || []) assert.ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+0[12]:00$/.test(w.od) && w.cena > 0, `historiaCenEur ${k}: ${JSON.stringify(w)}`);
      for (let i = 1; i < (h || []).length; i++) assert.ok(Date.parse(h[i].od) > Date.parse(h[i - 1].od), `historiaCenEur ${k}: kolejność dat`);
    }
});

test('tokeny: podpis, typ, wygaśnięcie, podróbka', async () => {
  const env = srodowisko();
  const t = await podpisz(env, { t: 'sesja', e: 'a@b.pl', x: teraz() + 60 });
  assert.equal((await sprawdzToken(env, t, 'sesja')).e, 'a@b.pl');
  assert.equal(await sprawdzToken(env, t, 'link'), null);
  assert.equal(await sprawdzToken({ SEKRET: 'inny' }, t, 'sesja'), null);
  const [c, p] = t.split('.');
  const podrobka = Buffer.from(JSON.stringify({ t: 'sesja', e: 'x@y.pl', x: teraz() + 60 })).toString('base64url') + '.' + p;
  assert.equal(await sprawdzToken(env, podrobka, 'sesja'), null);
  assert.equal(await sprawdzToken(env, await podpisz(env, { t: 'sesja', e: 'a@b.pl', x: teraz() - 1 }), 'sesja'), null);
  assert.equal(await sprawdzToken(env, c, 'sesja'), null);
});

test('logowanie linkiem: link wraca na kurs, sesja bez zakupu nie ma dostępu', async () => {
  const env = srodowisko();
  const { d } = await zJson(await zapytanie(env, 'POST', '/api/zaloguj', { email: ' Kursant@Example.com ', wroc: SITE + '/kursy/?x=1', hash: '#/test-platny/02-02' }));
  const u = new URL(d.link);
  assert.equal(u.origin + u.pathname, SITE + '/kursy/');
  assert.equal(u.hash, '#/test-platny/02-02');
  const s = (await zJson(await zapytanie(env, 'POST', '/api/zaloguj/link', { t: u.searchParams.get('zaloguj') }))).d;
  assert.equal(s.email, 'kursant@example.com');
  assert.deepEqual(s.kursy, ['test-logowanie'], 'po zalogowaniu tylko kurs „po zalogowaniu”, bez płatnego');
  assert.equal((await zapytanie(env, 'GET', '/api/tresc/test-platny', null, bearer(s.sesja))).status, 403);
  assert.equal((await zapytanie(env, 'GET', '/api/tresc/test-platny')).status, 401);
  assert.equal((await zapytanie(env, 'POST', '/api/zaloguj/link', { t: 'zly.token' })).status, 401);
});

test('logowanie linkiem: obca strona powrotu, zły e-mail, limit linków, bez DEV link nie wraca', async () => {
  const env = srodowisko();
  assert.equal((await zapytanie(env, 'POST', '/api/zaloguj', { email: 'a@b.pl', wroc: 'https://zly.example/kursy/' })).status, 400);
  assert.equal((await zapytanie(env, 'POST', '/api/zaloguj', { email: 'nie-email', wroc: SITE + '/kursy/' })).status, 400);
  for (let i = 0; i < 5; i++) assert.equal((await zapytanie(env, 'POST', '/api/zaloguj', { email: 'a@b.pl', wroc: SITE + '/kursy/' })).status, 200);
  assert.equal((await zapytanie(env, 'POST', '/api/zaloguj', { email: 'a@b.pl', wroc: SITE + '/kursy/' })).status, 429);
  const prod = srodowisko({ DEV: undefined, RESEND_KEY: 're_x' });
  zadania = [];
  const { d } = await zJson(await zapytanie(prod, 'POST', '/api/zaloguj', { email: 'a@b.pl', wroc: SITE + '/kursy/' }));
  assert.equal(d.link, undefined);
  const mail = JSON.parse(zadania.find(z => z.u.includes('resend')).o.body);
  assert.deepEqual(mail.to, ['a@b.pl']);
  assert.match(mail.text, /\?zaloguj=/);
});

test('kasa po angielsku: locale en, nazwa_en, jezyk w metadanych; język klienta Stripe po zakupie', async () => {
  const env = srodowisko();
  stripeOdp['checkout/sessions'] = { id: 'cs_test_en', url: 'https://checkout.stripe.com/c/pay/cs_test_en' };
  zadania = [];
  await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', hash: '#/test-platny-en', zgoda14: true, jezyk: 'en' });
  let f = new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body);
  assert.equal(f.get('locale'), 'en');
  assert.equal(f.get('line_items[0][price_data][product_data][name]'), 'Test course');
  assert.equal(f.get('metadata[jezyk]'), 'en');
  assert.equal(f.get('custom_text[submit][message]'), 'By clicking “Pay”, you place an order with an obligation to pay. Access to the course starts immediately after payment, as you requested on our page. Your right of withdrawal expires when access starts.');
  assert.equal(f.get('line_items[0][price_data][currency]'), 'pln', 'cena zawsze w PLN (Adaptive Pricing przelicza w kasie)');
  zadania = [];
  await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', zgoda14: true, jezyk: 'xx' });
  f = new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body);
  assert.equal(f.get('locale'), 'pl');
  assert.equal(f.get('line_items[0][price_data][product_data][name]'), PRODUKTY.produkty[KURS].nazwa);
  assert.equal(f.get('metadata[jezyk]'), null);
  // Po zakupie: preferred_locales klienta Stripe = język kasy; błąd Stripe nie blokuje dostępu
  stripeOdp['checkout/sessions/cs_test_en'] = sesjaCheckout({ id: 'cs_test_en', customer: 'cus_en', customer_details: { email: 'en@example.com' }, metadata: { produkt: 'kurs:test-platny', konto: 'en@example.com', jezyk: 'en' } });
  stripeOdp['customers/cus_en'] = { id: 'cus_en' };
  zadania = [];
  assert.equal((await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_en' })).status, 200);
  const c = zadania.find(x => x.u.endsWith('customers/cus_en'));
  assert.ok(c, 'aktualizacja klienta Stripe');
  assert.equal(new URLSearchParams(c.o.body).get('preferred_locales[0]'), 'en');
  const rek = JSON.parse(env.DOSTEP.m.get('u:en@example.com'));
  assert.equal(rek.zakupy.cs_test_en.jezyk, 'en');
  stripeOdp['checkout/sessions/cs_test_pl'] = sesjaCheckout({ id: 'cs_test_pl', customer: 'cus_brak', customer_details: { email: 'pl@example.com' }, metadata: { produkt: 'kurs:test-platny', konto: 'pl@example.com' } });
  assert.equal((await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_pl' })).status, 200, 'błąd preferred_locales nie blokuje');
  assert.ok(JSON.parse(env.DOSTEP.m.get('u:pl@example.com')).kursy[KURS]);
});

test('e-mail po angielsku: tekst PRAWNE, kwoty i daty po angielsku, cztery załączniki; po polsku bez zmian', () => {
  const env = { SPRZEDAWCA: 'Sprzedawca PL', SPRZEDAWCA_EN: 'Seller EN', REGULAMIN_PDF: 'https://x/r.pdf', FORMULARZ_PDF: 'https://x/f.pdf', TERMS_PDF: 'https://x/t.pdf', WITHDRAWAL_PDF: 'https://x/w.pdf' };
  const kiedy = Date.UTC(2026, 11, 16, 11, 15) / 1000;
  const z = { produkt: 'kurs:test-platny', nazwa: PRODUKTY.produkty[KURS].nazwa, kwota: 24900, waluta: 'pln', kiedy, zgoda14: new Date((kiedy - 60) * 1000).toISOString(), konsultacje: 0, jezyk: 'en' };
  const m = trescPotwierdzenia(env, z);
  assert.equal(m.subject, 'Purchase confirmation: Test course – House of EBM');
  assert.match(m.text, /^Hello,\n\nthank you for your purchase\./);
  assert.match(m.text, /- Price: PLN 249\.00 \(final price; the Seller is exempt from VAT under Article 113\(1\) of the Polish VAT Act\), paid on 16 December 2026/);
  assert.match(m.text, /- Access: unlimited, from 16 December 2026/);
  assert.match(m.text, /- Seller: Seller EN, info@houseofebm\.com/);
  assert.match(m.text, /so your right to withdraw from this contract has expired\./);
  assert.match(m.text, /Stripe will also send a payment confirmation\./);
  assert.deepEqual(m.zalaczniki.map(x => x.path), ['https://x/t.pdf', 'https://x/r.pdf', 'https://x/w.pdf', 'https://x/f.pdf']);
  const zero = trescPotwierdzenia(env, { ...z, kwota: 0, rabat: 'KOD100' });
  assert.match(zero.text, /- Price: PLN 0\.00 \(regular price PLN 99\.00, discount code KOD100, no payment\)/);
  assert.ok(!/Stripe will also send/.test(zero.text) && /Before concluding the contract/.test(zero.text));
  const pl = trescPotwierdzenia(env, { ...z, jezyk: undefined });
  assert.match(pl.subject, /^Potwierdzenie zakupu: /);
  assert.equal(pl.zalaczniki.length, 2);
  const o = trescOdstapienia(env, { ...z, odstapiono: kiedy });
  assert.match(o.text, /^On 16 December 2026 we received your notice of withdrawal from the contract: Test course, concluded on 16 December 2026\./);
  assert.match(o.text, /We will refund PLN 249\.00/);
});

test('zakup: Checkout dla kursu i abonamentu, zły produkt i obca strona odrzucone', async () => {
  const env = srodowisko();
  stripeOdp['checkout/sessions'] = { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' };
  zadania = [];
  const { status, d } = await zJson(await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', hash: '#/test-platny', zgoda14: true }));
  assert.equal(status, 200);
  assert.equal(d.url, 'https://checkout.stripe.com/c/pay/cs_test_1');
  const z = zadania.find(x => x.u.endsWith('checkout/sessions'));
  const f = new URLSearchParams(z.o.body);
  assert.equal(z.o.headers.Authorization, 'Bearer sk_live_x');
  assert.equal(f.get('mode'), 'payment');
  assert.equal(f.get('metadata[produkt]'), 'kurs:test-platny');
  assert.equal(f.get('line_items[0][price_data][unit_amount]'), String(PRODUKTY.produkty[KURS].cena));
  assert.equal(f.get('line_items[0][price_data][currency]'), 'pln');
  assert.equal(f.get('success_url'), SITE + '/kursy/?kupiono={CHECKOUT_SESSION_ID}#/test-platny');
  assert.equal(f.get('cancel_url'), SITE + '/kursy/#/test-platny');
  assert.equal(f.get('invoice_creation[enabled]'), null, 'bez faktur Stripe przy zakupie jednorazowym');

  zadania = [];
  const s = await zaloguj(env, 'abo@example.com');
  await zapytanie(env, 'POST', '/api/kup', { produkt: 'abonament:rok', wroc: SITE + '/kursy/', zgoda14: true }, bearer(s.sesja));
  const g = new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body);
  assert.equal(g.get('mode'), 'subscription');
  assert.equal(g.get('line_items[0][price_data][recurring][interval]'), 'year');
  assert.equal(g.get('subscription_data[metadata][produkt]'), 'abonament:rok');
  assert.equal(g.get('customer_email'), 'abo@example.com');
  assert.equal(g.get('invoice_creation[enabled]'), null);

  // Bez wyraźnego żądania dostępu przed upływem 14 dni nie ma kasy; z nim data żądania idzie do metadanych
  assert.equal((await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/' })).status, 400);
  assert.match(f.get('metadata[zgoda_14dni]'), /^\d{4}-\d\d-\d\dT/);
  assert.equal((await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:nie-ma', wroc: SITE + '/kursy/', zgoda14: true })).status, 400);
  assert.equal((await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: 'https://zly.example/', zgoda14: true })).status, 400);
});

test('po zakupie: dostęp, automatyczne logowanie, treść z podpisanymi filmami i obrazkami', async () => {
  const env = srodowisko();
  stripeOdp['checkout/sessions/cs_test_abc'] = sesjaCheckout({ metadata: { produkt: 'kurs:test-platny', konto: 'kursant@example.com' } });
  const { status, d } = await zJson(await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_abc' }));
  assert.equal(status, 200);
  assert.equal(d.email, 'kursant@example.com');
  assert.deepEqual(d.kursy.sort(), [KURS, 'test-logowanie', 'test-platny-en'].sort()); // zakup kursu bazowego otwiera też jego wersję językową
  const t = await zJson(await zapytanie(env, 'GET', '/api/tresc/test-platny', null, bearer(d.sesja)));
  assert.equal(t.status, 200);
  assert.deepEqual(Object.keys(t.d.lekcje).sort(), Object.keys(TRESC[KURS].lekcje).sort());
  const [id, film] = Object.entries(t.d.media)[0];
  assert.equal(film.bunny, TRESC[KURS].wideo[id]);
  assert.equal(film.token, hex(await wc.subtle.digest('SHA-256', enc.encode('bunny-klucz' + film.bunny + film.expires))));
  assert.ok(film.expires > teraz() + 3600);
  const zObrazkiem = Object.values(t.d.lekcje).find(l => /<img/.test(l.html || ''));
  assert.ok(zObrazkiem, 'płatna lekcja z obrazkiem');
  assert.doesNotMatch(zObrazkiem.html, /src="img\//);
  const adres = new URL(zObrazkiem.html.match(/src="([^"]+)"/)[1].replace(/&amp;/g, '&'));
  assert.equal(adres.origin, 'https://kursy-dostep.test');
  // Ten sam podpisany adres wydaje plik z R2; zmieniony podpis albo inny plik — 403
  const klucz = decodeURIComponent(adres.pathname.replace('/api/plik/', ''));
  await env.DOSTEP.put('plik:' + klucz, 'OBRAZEK');
  const r = await zapytanie(env, 'GET', adres.pathname + adres.search);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'OBRAZEK');
  assert.equal((await zapytanie(env, 'GET', adres.pathname + adres.search.replace(/p=(.)/, (_, c) => 'p=' + (c === 'Z' ? 'Y' : 'Z')))).status, 403);
  assert.equal((await zapytanie(env, 'GET', '/api/plik/test-platny/img/inny.png' + adres.search)).status, 403);
  // Załącznik: podpisany adres, pobieranie jako plik
  const zal = new URL(t.d.lekcje['01-02'].files[0].url);
  env.PLIKI = r2({ 'test-platny/pliki/notatki.pdf': '%PDF' }); // R2, gdy podpięty, ma pierwszeństwo
  const rz = await zapytanie(env, 'GET', zal.pathname + zal.search);
  assert.equal(rz.status, 200);
  assert.match(rz.headers.get('Content-Disposition'), /attachment/);
  assert.equal(rz.headers.get('Content-Type'), 'application/pdf');
  // Film wplecionego w tekst też podpisany; lekcja z podglądu nie przychodzi z Workera
  assert.ok(t.d.media['02-01-w1'].token);
  assert.equal(t.d.lekcje['01-01'], undefined);
  // Drugi raz ta sama sesja Checkout: dostęp bez zmian (idempotentnie)
  assert.equal((await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_abc' })).status, 200);
  assert.equal(Object.keys((await env.DOSTEP.get('u:kursant@example.com', 'json')).kursy).length, 1);
});

test('po zakupie: nieopłacona albo stara sesja Checkout nie loguje', async () => {
  const env = srodowisko();
  stripeOdp['checkout/sessions/cs_test_abc'] = sesjaCheckout({ payment_status: 'unpaid', status: 'open' });
  assert.equal((await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_abc' })).status, 402);
  stripeOdp['checkout/sessions/cs_test_abc'] = sesjaCheckout({ created: teraz() - 3 * 86400 });
  assert.equal((await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_abc' })).status, 401);
  assert.equal((await zapytanie(env, 'POST', '/api/kupiono', { s: '../../x' })).status, 400);
});

test('webhook: podpis Stripe, abonament przyznany i odebrany po anulowaniu', async () => {
  const env = srodowisko();
  const sub = { id: 'sub_1', object: 'subscription', status: 'active', current_period_end: teraz() + 30 * 86400 };
  const ev = { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_sub', metadata: { produkt: 'abonament:miesiac' }, subscription: 'sub_1', customer_details: { email: 'abo@example.com' } }) } };
  stripeOdp['subscriptions/sub_1'] = sub;
  const cialo = JSON.stringify(ev);
  assert.equal((await zapytanie(env, 'POST', '/api/stripe/webhook', cialo, { 'Stripe-Signature': 't=1,v1=zly' })).status, 400);
  assert.equal((await zapytanie(env, 'POST', '/api/stripe/webhook', cialo, { 'Stripe-Signature': await podpisStripe('whsec_test', cialo, teraz() - 600) })).status, 400);
  assert.equal((await zapytanie(env, 'POST', '/api/stripe/webhook', cialo, { 'Stripe-Signature': await podpisStripe('whsec_test', cialo) })).status, 200);
  let rek = await env.DOSTEP.get('u:abo@example.com', 'json');
  assert.ok(maDostep(rek, KURS));
  const s = await zaloguj(env, 'abo@example.com');
  assert.equal(s.abonament.aktywny, true);
  assert.equal((await zapytanie(env, 'GET', '/api/tresc/test-platny', null, bearer(s.sesja))).status, 200);
  const anul = JSON.stringify({ type: 'customer.subscription.deleted', data: { object: { ...sub, status: 'canceled' } } });
  await zapytanie(env, 'POST', '/api/stripe/webhook', anul, { 'Stripe-Signature': await podpisStripe('whsec_test', anul) });
  rek = await env.DOSTEP.get('u:abo@example.com', 'json');
  assert.ok(!maDostep(rek, KURS));
  assert.equal((await zapytanie(env, 'GET', '/api/tresc/test-platny', null, bearer(s.sesja))).status, 403);
  assert.ok(await sprawdzPodpisStripe('whsec_test', 'x', await podpisStripe('whsec_test', 'x')));
});

test('pakiet „wszystkie” daje dostęp do każdego płatnego kursu; kurs darmowy otwarty', async () => {
  const rek = { kursy: {}, wszystkie: { od: 1 }, abonament: null };
  for (const s of PRODUKTY.platne) assert.ok(maDostep(rek, s));
  assert.ok(maDostep({ kursy: {}, wszystkie: null, abonament: null }, 'kurs-darmowy'));
  assert.ok(!maDostep({ kursy: {}, wszystkie: null, abonament: { status: 'active', do: teraz() - 3 * 86400 } }, KURS));
});

test('Google: poprawny token ID loguje, zły odbiorca, wystawca albo podpis — nie', async () => {
  const { publicKey, privateKey } = await wc.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwt = async (dane, klucz = privateKey) => {
    const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url'), p = Buffer.from(JSON.stringify(dane)).toString('base64url');
    return `${h}.${p}.${Buffer.from(await wc.subtle.sign('RSASSA-PKCS1-v1_5', klucz, enc.encode(`${h}.${p}`))).toString('base64url')}`;
  };
  const env = srodowisko(), klucz = async kid => kid === 'k1' ? publicKey : null;
  const dobre = { iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID, exp: teraz() + 300, email: 'Ola@Gmail.com', email_verified: true };
  assert.equal(await sprawdzGoogle(env, await jwt(dobre), klucz), 'ola@gmail.com');
  assert.equal(await sprawdzGoogle(env, await jwt({ ...dobre, aud: 'inny' }), klucz), null);
  assert.equal(await sprawdzGoogle(env, await jwt({ ...dobre, iss: 'evil' }), klucz), null);
  assert.equal(await sprawdzGoogle(env, await jwt({ ...dobre, email_verified: false }), klucz), null);
  assert.equal(await sprawdzGoogle(env, await jwt({ ...dobre, exp: teraz() - 1 }), klucz), null);
  const obcy = await wc.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign']);
  assert.equal(await sprawdzGoogle(env, await jwt(dobre, obcy.privateKey), klucz), null);
  assert.equal(await sprawdzGoogle({ ...env, GOOGLE_CLIENT_ID: '' }, await jwt(dobre), klucz), null);
});

test('CORS: tylko dozwolone strony; cennik publiczny bez danych Stripe', async () => {
  const env = srodowisko();
  const r = await zapytanie(env, 'GET', '/api/produkty');
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), SITE);
  const d = await r.json();
  assert.ok(d.produkty.some(p => p.id === 'kurs:test-platny'));
  assert.doesNotMatch(JSON.stringify(d), /sk_|whsec|sekret/);
  const obca = await worker.fetch(new Request('https://kursy-dostep.test/api/produkty', { headers: { Origin: 'https://zly.example' } }), env);
  assert.equal(obca.headers.get('Access-Control-Allow-Origin'), null);
  const pre = await worker.fetch(new Request('https://kursy-dostep.test/api/ja', { method: 'OPTIONS', headers: { Origin: SITE } }), env);
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('Access-Control-Allow-Headers'), /Authorization/);
  assert.equal((await zapytanie(env, 'GET', '/api/nie-ma')).status, 404);
});

test('kurs „po zalogowaniu”: bez sesji 401, po zalogowaniu treść bez zakupu', async () => {
  const env = srodowisko();
  assert.ok(TRESC['test-logowanie'].lekcje['01-02'] && !TRESC['test-logowanie'].lekcje['01-01']);
  assert.equal((await zapytanie(env, 'GET', '/api/tresc/test-logowanie')).status, 401);
  const s = await zaloguj(env, 'nowy@example.com');
  assert.ok(s.kursy.includes('test-logowanie') && !s.kursy.includes(KURS));
  const t = await zJson(await zapytanie(env, 'GET', '/api/tresc/test-logowanie', null, bearer(s.sesja)));
  assert.equal(t.status, 200);
  assert.match(t.d.lekcje['01-02'].html, /Tylko dla zalogowanych/);
  assert.equal(produkt('kurs:test-logowanie'), null, 'kursu po zalogowaniu nie da się kupić');
  assert.ok(!maDostep(null, 'test-logowanie') && maDostep(null, 'kurs-publiczny'));
});

test('pakiet 12 miesięcy: jednorazowy, kolejny przedłuża, po terminie brak dostępu', async () => {
  const env = srodowisko();
  stripeOdp['checkout/sessions'] = { id: 'cs_test_r', url: 'https://checkout.stripe.com/x' };
  zadania = [];
  await zapytanie(env, 'POST', '/api/kup', { produkt: 'pakiet:rok', wroc: SITE + '/kursy/', zgoda14: true });
  const f = new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body);
  assert.equal(f.get('mode'), 'payment');
  assert.equal(f.get('line_items[0][price_data][recurring][interval]'), null);
  stripeOdp['checkout/sessions/cs_test_r1'] = sesjaCheckout({ id: 'cs_test_r1', metadata: { produkt: 'pakiet:rok', konto: 'kursant@example.com' } });
  const { d } = await zJson(await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_r1' }));
  assert.ok(d.kursy.includes(KURS) && d.wszystkie.aktywny);
  assert.ok(Math.abs(d.wszystkie.do - (teraz() + 365 * 86400)) < 60);
  stripeOdp['checkout/sessions/cs_test_r2'] = sesjaCheckout({ id: 'cs_test_r2', metadata: { produkt: 'pakiet:rok', konto: 'kursant@example.com' } });
  const d2 = (await zJson(await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_r2' }))).d;
  assert.ok(Math.abs(d2.wszystkie.do - (teraz() + 730 * 86400)) < 60, 'drugi pakiet od końca pierwszego');
  assert.ok(!maDostep({ kursy: {}, wszystkie: { od: 1, do: teraz() - 1 }, abonament: null }, KURS));
  // Wygasły pakiet nie odbiera kursów „po zalogowaniu”: te są darmowe dla każdego zalogowanego
  const wygasly = { kursy: {}, wszystkie: { od: 1, do: teraz() - 1 }, abonament: null, zakupy: {}, zgody: {} };
  assert.ok(maDostep(wygasly, 'test-logowanie'));
  await env.DOSTEP.put('u:po-terminie@example.com', JSON.stringify(wygasly));
  const s = await zaloguj(env, 'po-terminie@example.com');
  assert.deepEqual(s.kursy, ['test-logowanie']);
  assert.equal(s.wszystkie.aktywny, false);
  assert.equal((await zapytanie(env, 'GET', '/api/tresc/test-logowanie', null, bearer(s.sesja))).status, 200);
  assert.equal((await zapytanie(env, 'GET', '/api/tresc/test-platny', null, bearer(s.sesja))).status, 403);
});

test('potwierdzenie zakupu e-mailem: raz, z oświadczeniem o 14 dniach', async () => {
  const env = srodowisko({ RESEND: { get: async () => 're_ze_store' }, SPRZEDAWCA: 'Firma Testowa', REGULAMIN_PDF: 'https://example.com/r.pdf', FORMULARZ_PDF: 'https://example.com/f.pdf' });
  const ses = sesjaCheckout({ id: 'cs_test_m', amount_total: 9900, currency: 'pln', metadata: { produkt: 'kurs:test-platny', zgoda_14dni: new Date().toISOString() } });
  stripeOdp['checkout/sessions/cs_test_m'] = ses;
  zadania = [];
  await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_m' });
  const cialoW = JSON.stringify({ type: 'checkout.session.completed', data: { object: ses } });
  await zapytanie(env, 'POST', '/api/stripe/webhook', cialoW, { 'Stripe-Signature': await podpisStripe('whsec_test', cialoW) });
  const maile = zadania.filter(z => z.u.includes('resend')).map(z => JSON.parse(z.o.body)).filter(m => m.to[0] !== 'info@houseofebm.com');
  assert.equal(maile.length, 1, 'jeden e-mail mimo powrotu z kasy i webhooka');
  assert.equal(zadania.find(z => z.u.includes('resend')).o.headers.Authorization, 'Bearer re_ze_store', 'klucz z Secrets Store');
  assert.equal(maile[0].subject, 'Potwierdzenie zakupu: Kurs testowy');
  assert.deepEqual(maile[0].attachments.map(x => x.filename), ['Regulamin-House-of-EBM.pdf', 'Formularz-odstapienia-od-umowy.pdf'], 'Regulamin i formularz w PDF');
  assert.match(maile[0].text, /99,00 zł/);
  assert.match(maile[0].text, /przed upływem 14 dni na odstąpienie od umowy/);
  assert.match(maile[0].text, /tracisz wtedy prawo odstąpienia/);
  assert.match(maile[0].text, /Fakturę \(bez VAT – sprzedawca zwolniony z VAT na podstawie art\. 113 ust\. 1 ustawy o VAT\) wystawimy na Twoje żądanie/);
  assert.ok(!/Rachunek/.test(maile[0].text));
  assert.match(maile[0].text, /Sprzedawca: Firma Testowa/);
  const rek = await env.DOSTEP.get('u:kursant@example.com', 'json');
  assert.ok(rek.zakupy.cs_test_m.zgoda14);
});

test('powiadomienia właściciela: nowe konto raz, zakup raz, awaria poczty nie blokuje', async () => {
  const env = srodowisko({ RESEND_KEY: 're_x' });
  const info = () => maileDo().filter(m => m.to[0] === 'info@houseofebm.com');
  zadania = [];
  await zaloguj(env, 'nowy@example.com');
  let m = info();
  assert.equal(m.length, 1); assert.equal(m[0].subject, 'Nowe konto: nowy@example.com'); assert.equal(m[0].reply_to, 'nowy@example.com'); assert.match(m[0].text, /Newsletter: nie/);
  zadania = []; await zaloguj(env, 'nowy@example.com');
  assert.equal(info().length, 0, 'kolejne logowanie bez powiadomienia');
  // Konto sprzed wprowadzenia k: (ślad starej akceptacji Regulaminu) nie jest nowe
  await env.DOSTEP.put('u:dawny@example.com', JSON.stringify({ regulamin: { wersja: '2026-12-13', data: '2026-12-14T10:00:00.000Z' } }));
  zadania = []; await zaloguj(env, 'dawny@example.com');
  assert.equal(info().length, 0, 'dawne konto');
  // Zakup: powrót z kasy i webhook = jedno powiadomienie; kupujący przy pierwszym logowaniu nie jest zgłaszany drugi raz
  const ses = sesjaCheckout({ id: 'cs_live_p1', amount_total: 7900, currency: 'eur', customer_details: { email: 'kupiec@example.com' }, metadata: { produkt: 'kurs:test-platny', jezyk: 'en', rabat: 'KOD-X' } });
  stripeOdp['checkout/sessions/cs_live_p1'] = ses;
  zadania = [];
  await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_live_p1' });
  assert.equal((await webhook(env, { type: 'checkout.session.completed', data: { object: ses } })).status, 200);
  await zaloguj(env, 'kupiec@example.com');
  m = info();
  assert.equal(m.length, 1); assert.equal(m[0].subject, 'Nowy zakup: Kurs testowy, 79,00 EUR');
  for (const w of [/Kupujący: kupiec@example\.com \(pierwszy zakup\)/, /Kod rabatowy: KOD-X/, /Strona: angielska/, /cs_live_p1/]) assert.match(m[0].text, w);
  const idem = zadania.filter(z => z.u.includes('resend')).map(z => z.o.headers['Idempotency-Key']).find(k => /^powiadomienie\//.test(k || ''));
  assert.match(idem, /^powiadomienie\/[0-9a-f]{32}$/, 'klucz bez adresu e-mail');
  // Zakup testowy Stripe jest oznaczony
  zadania = [];
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_p2', customer_details: { email: 'kupiec@example.com' } }) } });
  assert.match(info()[0].subject, /^TEST · Nowy zakup/); assert.match(info()[0].text, /kolejny zakup/);
  // Awaria Resend: konto i dostęp powstają
  const f0 = globalThis.fetch, e0 = console.error; console.error = () => {};
  try {
    globalThis.fetch = async (u, o) => String(u).includes('resend') && /Now[ey] /.test(JSON.parse(o.body).subject) ? new Response('x', { status: 500 }) : f0(u, o);
    assert.ok((await zaloguj(env, 'awaria@example.com')).sesja);
    await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_live_p3', customer_details: { email: 'awaria@example.com' } }) } });
    assert.ok((await env.DOSTEP.get('u:awaria@example.com', 'json')).zakupy.cs_live_p3);
  } finally { globalThis.fetch = f0; console.error = e0; }
});

test('zgody: jedna (newsletter), niezaznaczona domyślnie, zapisana z datą i wersją; cofnięcie z konta', async () => {
  const env = srodowisko();
  const bez = await zaloguj(env, 'z1@example.com');
  assert.deepEqual(bez.zgody, { newsletter: false });
  const { d } = await zJson(await zapytanie(env, 'POST', '/api/zaloguj', { email: 'z2@example.com', wroc: SITE + '/kursy/', zgody: { newsletter: true, marketing: true } }));
  const s = (await zJson(await zapytanie(env, 'POST', '/api/zaloguj/link', { t: new URL(d.link).searchParams.get('zaloguj') }))).d;
  assert.deepEqual(s.zgody, { newsletter: true });
  const rek = await env.DOSTEP.get('u:z2@example.com', 'json');
  assert.equal(rek.zgody.newsletter.skad, 'link');
  assert.equal(rek.zgody.newsletter.wersja, '2026-12-13');
  assert.equal(rek.zgody.marketing, undefined, 'drugiej zgody już nie ma');
  assert.match(rek.zgody.newsletter.kiedy, /^\d{4}-/);
  const po = (await zJson(await zapytanie(env, 'POST', '/api/konto/zgody', { newsletter: false }, bearer(s.sesja)))).d;
  assert.deepEqual(po.zgody, { newsletter: false });
  // Ponowne logowanie bez zaznaczenia niczego nie zmienia
  await zaloguj(env, 'z2@example.com');
  assert.equal((await env.DOSTEP.get('u:z2@example.com', 'json')).zgody.newsletter.tak, false);
});

test('Regulamin: wymagana akceptacja aktualnej wersji przy logowaniu i zakupie; wersja zapisana na koncie i w zakupie', async () => {
  const env = srodowisko();
  for (const regulamin of [undefined, null, '2020-01-01']) {
    const r = await zJson(await zapytanie(env, 'POST', '/api/zaloguj', { email: 'r@example.com', wroc: SITE + '/kursy/', regulamin }));
    assert.equal(r.status, 400); assert.equal(r.d.blad, 'brak_regulaminu');
  }
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/zaloguj/google', { credential: 'x', regulamin: null }))).d.blad, 'brak_regulaminu');
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', zgoda14: true, regulamin: null }))).d.blad, 'brak_regulaminu');
  const s = await zaloguj(env, 'r@example.com');
  assert.equal(s.regulamin, '2026-12-13');
  const rek = await env.DOSTEP.get('u:r@example.com', 'json');
  assert.equal(rek.regulamin.wersja, '2026-12-13'); assert.equal(rek.regulamin.zrodlo, 'link'); assert.match(rek.regulamin.data, /^\d{4}-/);
  assert.equal((await zJson(await zapytanie(env, 'GET', '/api/produkty'))).d.regulamin, '2026-12-13');
  zadania = [];
  await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', zgoda14: true });
  const kasa = zadania.find(z => /checkout\/sessions$/.test(z.u));
  assert.equal(new URLSearchParams(kasa.o.body).get('metadata[regulamin]'), '2026-12-13');
});

const webhook = async (env, ev) => { const c = JSON.stringify(ev); return zapytanie(env, 'POST', '/api/stripe/webhook', c, { 'Stripe-Signature': await podpisStripe('whsec_test', c) }); };
const maileDo = () => zadania.filter(z => z.u.includes('resend')).map(z => JSON.parse(z.o.body));

test('ścieżka jednorazowo: kursy ze ścieżki bezterminowo, cennik pokazuje ich listę', async () => {
  const env = srodowisko();
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_sc', metadata: { produkt: 'pakiet:sciezka' }, customer_details: { email: 'sc@example.com' } }) } });
  const rek = await env.DOSTEP.get('u:sc@example.com', 'json');
  assert.ok(rek.kursy[KURS] && maDostep(rek, KURS));
  assert.equal(rek.wszystkie, null, 'ścieżka nie daje „wszystkich kursów”');
  assert.equal(rek.zakupy.cs_test_sc.do, null);
  const { d } = await zJson(await zapytanie(env, 'GET', '/api/produkty'));
  assert.deepEqual(d.produkty.find(x => x.id === 'pakiet:sciezka').kursy, [KURS]);
  // Ścieżka z kursem spoza „platne” jest błędem cennika: nie do kupienia
  assert.equal(produkt('pakiet:sciezka').kursy[0], KURS);
});

test('abonament ścieżki: tylko kartą, tylko kursy ścieżki, 14 dni na nieudaną płatność', async () => {
  const env = srodowisko();
  stripeOdp['checkout/sessions'] = { id: 'cs_test_2', url: 'https://checkout.stripe.com/x' };
  zadania = [];
  await zapytanie(env, 'POST', '/api/kup', { produkt: 'abonament:sciezka', wroc: SITE + '/kursy/', zgoda14: true });
  const g = new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body);
  assert.equal(g.get('mode'), 'subscription');
  assert.equal(g.get('payment_method_types[0]'), 'card');
  assert.equal(g.get('line_items[0][price_data][recurring][interval]'), 'month');
  assert.match(g.get('custom_text[submit][message]'), /odnawia się automatycznie co miesiąc; anulujesz go w każdej chwili/);
  const a = (status, d) => ({ kursy: {}, wszystkie: null, abonament: { status, do: teraz() + d * 86400, produkt: 'abonament:sciezka', kursy: [KURS] } });
  assert.ok(maDostep(a('active', 10), KURS));
  assert.ok(!maDostep({ kursy: {}, wszystkie: null, abonament: { status: 'active', do: teraz() + 9e5, kursy: ['inny-kurs'] } }, KURS), 'abonament innych kursów');
  assert.ok(maDostep(a('past_due', -10), KURS), 'płatność ponawiana: dostęp do 14 dni');
  assert.ok(!maDostep(a('past_due', -15), KURS), 'po 14 dniach bez zapłaty brak dostępu');
  assert.ok(!maDostep(a('unpaid', 10), KURS));
  assert.ok(!maDostep(a('canceled', 10), KURS));
});

test('abonament: e-mail przy każdym odnowieniu (raz) i przy nieudanej płatności', async () => {
  const env = srodowisko({ RESEND_KEY: 're_test' });
  await env.DOSTEP.put('sub:sub_9', 'ab@example.com');
  await env.DOSTEP.put('u:ab@example.com', JSON.stringify({ kursy: {}, abonament: { id: 'sub_9', status: 'active', do: teraz() + 9e5, produkt: 'abonament:sciezka' }, zakupy: {}, zgody: {} }));
  const inv = (o = {}) => ({ id: 'in_1', object: 'invoice', subscription: 'sub_9', billing_reason: 'subscription_cycle', amount_paid: 2900, amount_due: 2900, currency: 'pln',
    hosted_invoice_url: 'https://invoice.stripe.com/i/x', lines: { data: [{ period: { start: teraz(), end: teraz() + 30 * 86400 } }] }, ...o });
  zadania = [];
  await webhook(env, { type: 'invoice.paid', data: { object: inv() } });
  await webhook(env, { type: 'invoice.paid', data: { object: inv() } });
  await webhook(env, { type: 'invoice.paid', data: { object: inv({ id: 'in_0', billing_reason: 'subscription_create' }) } });
  let m = maileDo();
  assert.equal(m.length, 1, 'jedno potwierdzenie mimo powtórzonego zdarzenia; pierwsza opłata ma e-mail o zakupie');
  assert.equal(m[0].to[0], 'ab@example.com');
  assert.match(m[0].subject, /Pobraliśmy opłatę za abonament: Ścieżka testowa – abonament/);
  assert.match(m[0].text, /29,00 zł/);
  assert.match(m[0].text, /Zarządzaj abonamentem/);
  zadania = [];
  await webhook(env, { type: 'invoice.payment_failed', data: { object: inv({ id: 'in_2' }) } });
  m = maileDo();
  assert.equal(m.length, 1);
  assert.match(m[0].subject, /Nie udało się pobrać opłaty/);
  assert.match(m[0].text, /14 dni/);
  // Abonament kupiony ze strony angielskiej: e-maile po angielsku
  await env.DOSTEP.put('u:ab@example.com', JSON.stringify({ ...(await env.DOSTEP.get('u:ab@example.com', 'json')), zakupy: { cs_en: { produkt: 'abonament:sciezka', subskrypcja: 'sub_9', jezyk: 'en', kiedy: teraz() } } }));
  zadania = [];
  await webhook(env, { type: 'invoice.paid', data: { object: inv({ id: 'in_3' }) } });
  m = maileDo();
  assert.equal(m.length, 1);
  assert.match(m[0].subject, /^Subscription payment received: /);
  assert.match(m[0].text, /PLN 29\.00/);
});

test('usunięcie konta: wymaga potwierdzenia, anuluje abonament w Stripe, kasuje dane dostępu', async () => {
  const env = srodowisko();
  const s = await zaloguj(env, 'us@example.com');
  const rek = await env.DOSTEP.get('u:us@example.com', 'json');
  await env.DOSTEP.put('u:us@example.com', JSON.stringify({ ...rek, abonament: { id: 'sub_u', status: 'active', do: teraz() + 9e5, produkt: 'abonament:sciezka' } }));
  await env.DOSTEP.put('sub:sub_u', 'us@example.com');
  stripeOdp['subscriptions/sub_u'] = { id: 'sub_u', status: 'active' };
  assert.equal((await zapytanie(env, 'POST', '/api/konto/usun', {}, bearer(s.sesja))).status, 400);
  assert.equal((await zapytanie(env, 'POST', '/api/konto/usun', { potwierdz: true })).status, 401);
  zadania = [];
  assert.equal((await zapytanie(env, 'POST', '/api/konto/usun', { potwierdz: true }, bearer(s.sesja))).status, 200);
  const z = zadania.find(x => x.u.endsWith('subscriptions/sub_u') && x.o.method === 'DELETE');
  assert.equal(z && z.o.method, 'DELETE', 'abonament anulowany od razu');
  assert.equal(await env.DOSTEP.get('u:us@example.com'), null);
  assert.equal(await env.DOSTEP.get('sub:sub_u'), null);
});

test('konsultacje: usługa bez pola 14 dni treści, dobrowolne pole usługi, prawo zapisane i sumowane', async () => {
  const env = srodowisko({ RESEND_KEY: 're_test' });
  stripeOdp['checkout/sessions'] = { id: 'cs_test_k', url: 'https://checkout.stripe.com/k' };
  zadania = [];
  assert.equal((await zapytanie(env, 'POST', '/api/kup', { produkt: 'usluga:konsultacja', wroc: SITE + '/kursy/' })).status, 200, 'usługa bez zgoda14');
  let g = new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body);
  assert.equal(g.get('mode'), 'payment');
  assert.equal(g.get('metadata[zgoda_14dni]'), null);
  assert.equal(g.get('metadata[zgoda_usluga]'), null);
  assert.match(g.get('custom_text[submit][message]'), /Termin konsultacji ustalimy e-mailem/);
  zadania = [];
  await zapytanie(env, 'POST', '/api/kup', { produkt: 'usluga:konsultacje-5', wroc: SITE + '/kursy/', zgodaUsluga: true });
  g = new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body);
  assert.match(g.get('metadata[zgoda_usluga]'), /^\d{4}-/);
  assert.equal(produkt('usluga:bez-liczby'), null, 'usługa bez liczby konsultacji nie jest do kupienia');
  // Każdy produkt cyfrowy (kurs, ścieżka, pakiet roczny, abonament) bez pola „dostęp od razu”: brak zakupu
  for (const pr of ['kurs:test-platny', 'pakiet:sciezka', 'pakiet:rok', 'pakiet:wszystkie', 'abonament:miesiac', 'abonament:sciezka']) {
    const { status, d } = await zJson(await zapytanie(env, 'POST', '/api/kup', { produkt: pr, wroc: SITE + '/kursy/', zgodaUsluga: true }));
    assert.equal(status, 400, pr); assert.equal(d.blad, 'brak_zgody_14', pr);
  }

  zadania = [];
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_k1', amount_total: 39900, currency: 'pln', metadata: { produkt: 'usluga:konsultacja' }, customer_details: { email: 'k@example.com' } }) } });
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_k2', metadata: { produkt: 'pakiet:rok', zgoda_14dni: new Date().toISOString(), zgoda_usluga: new Date().toISOString() }, customer_details: { email: 'k@example.com' } }) } });
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_k2', metadata: { produkt: 'pakiet:rok' }, customer_details: { email: 'k@example.com' } }) } });
  const rek = await env.DOSTEP.get('u:k@example.com', 'json');
  assert.equal(rek.konsultacje.kupione, 2, 'usługa 1 + pakiet roczny 1; powtórzony webhook nie dodaje');
  assert.equal(rek.konsultacje.wykorzystane, 0);
  assert.equal(Object.keys(rek.kursy).length, 0, 'sama konsultacja nie daje kursów');
  assert.ok(maDostep(rek, KURS), 'pakiet roczny daje kursy');
  const m = maileDo().filter(x => x.to[0] !== 'info@houseofebm.com');
  assert.equal(m.length, 2);
  assert.ok(!/treści cyfrowych/.test(m[0].text), 'usługa: bez oświadczenia o treści cyfrowej');
  assert.match(m[0].text, /Pierwszą konsultację wyznaczymy po upływie tych 14 dni/);
  assert.match(m[1].text, /treści cyfrowych/);
  assert.match(m[1].text, /w Pakiecie bezpłatnie dodajemy 1 h konsultacji/);
  assert.ok(!/w cenie|w prezencie/.test(m[1].text), 'nie „w cenie” ani „w prezencie”');
  assert.match(m[1].text, /prawo odstąpienia od tej umowy wygasło/);
  assert.ok(!/rozpoczęcia konsultacji|Pierwszą konsultację wyznaczymy/.test(m[1].text), 'konsultacja w pakiecie bez pola 14 dni usługi');
  const s = await zaloguj(env, 'k@example.com');
  assert.deepEqual(s.konsultacje, { kupione: 2, wykorzystane: 0, zostalo: 2 });
  const { d } = await zJson(await zapytanie(env, 'GET', '/api/produkty'));
  assert.equal(d.produkty.find(x => x.id === 'usluga:konsultacje-5').konsultacje, 5);
  assert.ok(!d.produkty.find(x => x.id === 'usluga:bez-liczby'));
});

test('panel /admin/: tylko ADMINI; lista kont, ręczny dostęp do kursu (z terminem), odebranie; zakup obok', async () => {
  const env = srodowisko({ ADMINI: 'Szef@Example.com, inny@example.com' });
  const kursant = await zaloguj(env, 'kursant@example.com');
  const szef = await zaloguj(env, 'szef@example.com');
  // kolejne logowanie nie przepisuje u:<email> (tam są zakupy), tylko k:<email> z datami
  const przed = env.DOSTEP.m.get('u:kursant@example.com');
  await zaloguj(env, 'kursant@example.com');
  assert.equal(env.DOSTEP.m.get('u:kursant@example.com'), przed);
  assert.ok(env.DOSTEP.m.has('k:kursant@example.com'));
  // zwykły użytkownik i niezalogowany nie mają wstępu
  assert.equal((await zapytanie(env, 'GET', '/api/admin/uczestnicy', null, bearer(kursant.sesja))).status, 403);
  assert.equal((await zapytanie(env, 'GET', '/api/admin/uczestnicy')).status, 401);
  let { status, d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnicy', null, bearer(szef.sesja)));
  assert.equal(status, 200);
  const u = d.uczestnicy.find(x => x.email === 'kursant@example.com');
  assert.ok(u && u.utworzone > 0 && u.ostatnio > 0);
  assert.deepEqual(u.dostep, {});
  assert.ok(d.kursy.some(k => k.slug === KURS && k.platny));
  assert.equal(d.obcieto, false);
  const nadaj = async (cialo, kto = szef) => zJson(await zapytanie(env, 'POST', '/api/admin/dostep', cialo, bearer(kto.sesja)));
  assert.equal((await nadaj({ email: 'kursant@example.com', kurs: 'test-logowanie', akcja: 'nadaj' })).status, 400); // tylko płatne
  assert.equal((await nadaj({ email: 'kursant@example.com', kurs: KURS, akcja: 'nadaj' }, kursant)).status, 403);
  for (const zla of ['2001-01-01', '2099-02-30', '2099', '2099-1-1', '2099-12-31T00:00'])
    assert.equal((await nadaj({ email: 'kursant@example.com', kurs: KURS, akcja: 'nadaj', do: zla })).status, 400, zla);
  assert.equal((await nadaj({ email: 'kursant@example.com', kurs: KURS, akcja: 'nadaj' })).status, 200);
  assert.equal(env.DOSTEP.m.get('u:kursant@example.com'), przed, 'panel nie pisze do u:');
  // Nadanie wersji językowej zapisuje się na kursie bazowym (PL i EN to jeden produkt)
  assert.equal((await nadaj({ email: 'wersja@example.com', kurs: 'test-platny-en', akcja: 'nadaj' })).status, 200);
  { const g = JSON.parse(env.DOSTEP.m.get('g:wersja@example.com')); assert.ok(g.kursy[KURS] && !g.kursy['test-platny-en']); }
  assert.equal((await zapytanie(env, 'GET', '/api/tresc/' + KURS, null, bearer(kursant.sesja))).status, 200);
  ({ d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnicy', null, bearer(szef.sesja))));
  assert.equal(d.uczestnicy.find(x => x.email === 'kursant@example.com').dostep[KURS], 'admin');
  ({ d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnik?email=kursant@example.com', null, bearer(szef.sesja))));
  assert.equal(d.dostep[KURS].zrodlo, 'admin');
  assert.ok(d.konto.utworzone > 0);
  assert.equal(d.zmiany[0].akcja, 'nadaj');
  assert.equal(d.zmiany[0].kto, 'szef@example.com');
  // dostęp z terminem, który minął, już nie działa
  const g = JSON.parse(env.DOSTEP.m.get('g:kursant@example.com'));
  g.kursy[KURS].do = teraz() - 10; env.DOSTEP.m.set('g:kursant@example.com', JSON.stringify(g));
  assert.equal((await zapytanie(env, 'GET', '/api/tresc/' + KURS, null, bearer(kursant.sesja))).status, 403);
  // odebranie
  assert.equal((await nadaj({ email: 'kursant@example.com', kurs: KURS, akcja: 'nadaj', do: '2099-12-31' })).status, 200);
  assert.equal((await nadaj({ email: 'kursant@example.com', kurs: KURS, akcja: 'odbierz' })).status, 200);
  assert.equal((await zapytanie(env, 'GET', '/api/tresc/' + KURS, null, bearer(kursant.sesja))).status, 403);
  assert.equal((await nadaj({ email: 'kursant@example.com', kurs: KURS, akcja: 'odbierz' })).status, 409);
  // nadanie komuś, kto jeszcze się nie logował: widać go na liście
  assert.equal((await nadaj({ email: 'Nowy@Example.com', kurs: KURS, akcja: 'nadaj', do: '2099-12-31' })).status, 200);
  ({ d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnicy', null, bearer(szef.sesja))));
  assert.equal(d.uczestnicy.find(x => x.email === 'nowy@example.com').dostep[KURS], 'admin');
  // zakup nie rusza ręcznego wpisu i odwrotnie; lista bierze zakup z metadanych u: (bez czytania rekordu)
  stripeOdp['checkout/sessions/cs_test_abc'] = sesjaCheckout({ customer_details: { email: 'nowy@example.com' } });
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_abc' }))).status, 200);
  assert.equal(JSON.parse(env.DOSTEP.m.get('u:nowy@example.com')).kursy[KURS].zrodlo, 'cs_test_abc');
  ({ d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnicy', null, bearer(szef.sesja))));
  const nowy = d.uczestnicy.find(x => x.email === 'nowy@example.com');
  assert.equal(nowy.dostep[KURS], 'zakup');
  assert.equal(nowy.zakupow, 0, 'zakup testowy Stripe (cs_test_) poza sprzedażą');
  assert.equal(nowy.testowych, 1);
  assert.equal(nowy.wydano, 0);
  assert.equal((await nadaj({ email: 'nowy@example.com', kurs: KURS, akcja: 'nadaj' })).status, 409);
  assert.equal((await nadaj({ email: 'nowy@example.com', kurs: KURS, akcja: 'odbierz' })).status, 200); // ręczny znika, zakup zostaje
  const s2 = await zaloguj(env, 'nowy@example.com');
  assert.equal((await zapytanie(env, 'GET', '/api/tresc/' + KURS, null, bearer(s2.sesja))).status, 200);
  // stary zapis (ręczny dostęp w u:.kursy) działa i daje się odebrać
  await env.DOSTEP.put('u:stary@example.com', JSON.stringify({ kursy: { [KURS]: { od: 1, zrodlo: 'admin', przez: 'szef@example.com', do: null } }, zakupy: {}, zgody: {} }));
  ({ d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnicy', null, bearer(szef.sesja))));
  assert.equal(d.uczestnicy.find(x => x.email === 'stary@example.com').dostep[KURS], 'admin');
  assert.equal((await nadaj({ email: 'stary@example.com', kurs: KURS, akcja: 'odbierz' })).status, 200);
  assert.ok(!JSON.parse(env.DOSTEP.m.get('u:stary@example.com')).kursy[KURS]);
  // użyte kody rabatowe na liście i w szczegółach: zakup z kodem (metadane u:) i starszy skrót v: 2 (czytany rekord)
  stripeOdp['checkout/sessions/cs_live_kod'] = sesjaCheckout({ id: 'cs_live_kod', amount_total: 7920, customer_details: { email: 'zkodem@example.com' }, metadata: { produkt: 'kurs:test-platny', rabat: 'WIOSNA20' } });
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_live_kod' }))).status, 200);
  await env.DOSTEP.put('u:skrot2@example.com', JSON.stringify({ kursy: {}, zgody: {}, zakupy: { cs_live_1: { kiedy: 1, kwota: 1, rabat: 'STARY' }, cs_live_2: { kiedy: 2, kwota: 1, rabat: 'NOWY' },
    cs_live_3: { kiedy: 3, kwota: 1, rabat: 'STARY' }, cs_live_4: { kiedy: 4, kwota: 1, rabat: null }, cs_live_6: { kiedy: 6, kwota: 9900, rabat: null, zwrot: 7 }, cs_live_7: { kiedy: 7, kwota: 9900, rabat: null, odstapiono: 8 }, cs_test_5: { kiedy: 5, kwota: 1, rabat: 'TESTOWY' } } }), { metadata: { k: [], w: -1, a: null, z: 4, s: 4, p: 1, t: 1, v: 2 } });
  ({ d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnicy', null, bearer(szef.sesja))));
  const kody = e => d.uczestnicy.find(x => x.email === e).kody;
  assert.deepEqual(kody('zkodem@example.com'), ['WIOSNA20']);
  assert.deepEqual(kody('skrot2@example.com'), ['STARY', 'NOWY']);
  assert.deepEqual(kody('stary@example.com'), []);
  // starszy skrót: zwrócone i odstąpione zakupy też są poza sprzedażą
  const st = d.uczestnicy.find(x => x.email === 'skrot2@example.com');
  assert.deepEqual([st.zakupow, st.wydano, st.testowych], [4, 4, 1]);
  ({ d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnik?email=zkodem@example.com', null, bearer(szef.sesja))));
  assert.equal(d.zakupy[0].rabat, 'WIOSNA20');
  // Ceny w euro (24.12.2026): sprzedaż osobno w zł (s) i w euro (se); skrót bez se = całość w zł; zakup ma walutę
  await env.DOSTEP.put('u:euro@example.com', JSON.stringify({ kursy: {}, zgody: {}, zakupy: { cs_live_e1: { kiedy: 1, kwota: 9900, waluta: 'pln' }, cs_live_e2: { kiedy: 2, kwota: 2900, waluta: 'eur' } } }),
    { metadata: { k: [], w: -1, a: null, z: 2, s: 9900, se: 2900, p: 1, t: 0, r: [], v: 3 } });
  ({ d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnicy', null, bearer(szef.sesja))));
  const eu = d.uczestnicy.find(x => x.email === 'euro@example.com'), zk = d.uczestnicy.find(x => x.email === 'zkodem@example.com');
  assert.deepEqual([eu.wydano, eu.wydanoEur, zk.wydano, zk.wydanoEur], [9900, 2900, 7920, 0]);
  ({ d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnik?email=euro@example.com', null, bearer(szef.sesja))));
  assert.deepEqual(d.zakupy.map(z => [z.kwota, z.waluta]), [[2900, 'eur'], [9900, 'pln']]);
  // usunięcie konta kasuje też k: i g:
  assert.equal((await zapytanie(env, 'POST', '/api/konto/usun', { potwierdz: true }, bearer(s2.sesja))).status, 200);
  for (const p of ['u:', 'k:', 'g:']) assert.ok(!env.DOSTEP.m.has(p + 'nowy@example.com'), p);
});

test('panel /admin/: ruch z GoatCountera tylko przez Workera, tylko /stats/, klucz nie wychodzi do przeglądarki', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' });
  const szef = await zaloguj(env, 'szef@example.com');
  assert.equal((await zapytanie(env, 'GET', '/api/admin/ruch/stats/total', null, bearer(szef.sesja))).status, 503);
  env.GOATCOUNTER_TOKEN = 'gc-klucz';
  const stary = globalThis.fetch;
  let pytanie = null;
  globalThis.fetch = async (u, o) => { if (String(u).includes('goatcounter.com')) { pytanie = { u: String(u), o }; return new Response('{"total":12}', { status: 200 }); } return stary(u, o); };
  try {
    const { status, d, r } = await zJson(await zapytanie(env, 'GET', '/api/admin/ruch/stats/total?start=2026-12-01', null, bearer(szef.sesja)));
    assert.equal(status, 200);
    assert.equal(d.total, 12);
    assert.equal(pytanie.u, 'https://houseofebm.goatcounter.com/api/v0/stats/total?start=2026-12-01');
    assert.equal(pytanie.o.headers.Authorization, 'Bearer gc-klucz');
    assert.ok(!JSON.stringify([...r.headers]).includes('gc-klucz'));
    assert.equal((await zapytanie(env, 'GET', '/api/admin/ruch/sites', null, bearer(szef.sesja))).status, 404);
    // zły klucz GoatCountera: 502, nie 401 (401 wylogowałby admina)
    globalThis.fetch = async () => new Response('{}', { status: 401 });
    assert.equal((await zapytanie(env, 'GET', '/api/admin/ruch/stats/total', null, bearer(szef.sesja))).status, 502);
  } finally { globalThis.fetch = stary; }
});

test('kasa: produkcyjny Worker tylko z flagą SPRZEDAZ=wlaczona i sk_live, niezależnie od Origin i adresu powrotu; testowa kasa tylko w DEV', async () => {
  const prod = extra => srodowisko({ DEV: undefined, SITE, ...extra });
  const kup = async (env, wroc, nagl) => zJson(await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc, zgoda14: true }, nagl));
  // sk_test na produkcji: zamknięte z każdego adresu, także bez Origin i z localhost
  for (const [wroc, nagl] of [[SITE + '/kursy/', {}], [SITE + '/kursy/', { Origin: '' }], ['http://localhost:8751/kursy/', { Origin: 'http://localhost:8751' }]]) {
    const r = await kup(prod({ STRIPE_KEY: 'sk_test_x', SPRZEDAZ: 'wlaczona' }), wroc, nagl);
    assert.ok([400, 503].includes(r.status), wroc + ' ' + r.status);
  }
  // localhost i inne domeny nie są adresem powrotu na produkcji
  assert.equal((await zJson(await zapytanie(prod(), 'POST', '/api/zaloguj', { email: 'a@b.pl', wroc: 'http://localhost:8751/kursy/' }))).d.blad, 'zly_adres');
  assert.equal((await zJson(await zapytanie(prod(), 'POST', '/api/zaloguj', { email: 'a@b.pl', wroc: 'https://piotrspychalski.pl/kursy/' }))).d.blad, 'zly_adres');
  // sk_live bez flagi albo z „wstrzymana”: zamknięte
  for (const SPRZEDAZ of [undefined, 'wstrzymana']) {
    const env = prod({ SPRZEDAZ });
    assert.equal((await zJson(await zapytanie(env, 'GET', '/api/produkty'))).d.sprzedaz, false);
    const r = await kup(env, SITE + '/kursy/', {});
    assert.equal(r.status, 503); assert.equal(r.d.blad, 'sprzedaz_wkrotce');
  }
  // sk_live + flaga: otwarte
  stripeOdp['checkout/sessions'] = { id: 'cs_live_x', url: 'https://checkout.stripe.com/x' };
  assert.equal((await zJson(await zapytanie(prod({ SPRZEDAZ: 'wlaczona' }), 'GET', '/api/produkty'))).d.sprzedaz, true);
  assert.equal((await kup(prod({ SPRZEDAZ: 'wlaczona' }), SITE + '/kursy/', {})).status, 200);
  // DEV (wrangler dev): testowa kasa i localhost
  const dev = srodowisko({ STRIPE_KEY: 'sk_test_x', SPRZEDAZ: undefined });
  assert.equal((await zJson(await zapytanie(dev, 'GET', '/api/produkty', null, { Origin: 'http://localhost:8751' }))).d.sprzedaz, true);
  assert.equal((await kup(dev, 'http://localhost:8751/kursy/', { Origin: 'http://localhost:8751' })).status, 200);
});

test('po zakupie bez logowania (albo na cudzy adres) Worker nie wydaje sesji: tylko link logowania na adres z zakupu, raz', async () => {
  const env = srodowisko({ RESEND_KEY: 're_test' });
  // napastnik wpisuje w Stripe cudzy e-mail (np. admina): zakup przyznany ofierze, sesji brak
  stripeOdp['checkout/sessions/cs_test_obcy'] = sesjaCheckout({ id: 'cs_test_obcy', success_url: SITE + '/kursy/?kupiono={CHECKOUT_SESSION_ID}#/', customer_details: { email: 'szef@example.com' }, metadata: { produkt: 'kurs:test-platny' } });
  zadania = [];
  const r = await zJson(await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_obcy' }));
  assert.equal(r.status, 200);
  assert.equal(r.d.sesja, undefined); assert.equal(r.d.zaloguj, true);
  const m = zadania.filter(z => z.u.includes('resend')).map(z => JSON.parse(z.o.body));
  const link = m.find(x => /Logowanie/.test(x.subject));
  assert.ok(link, 'link logowania wysłany');
  assert.equal(link.to[0], 'szef@example.com');
  assert.match(link.text, /^https:\/\/houseofebm\.com\/kursy\/\?zaloguj=/m);
  zadania = [];
  await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_obcy' });
  assert.equal(zadania.filter(z => z.u.includes('resend') && /Logowanie/.test(JSON.parse(z.o.body).subject)).length, 0, 'link tylko raz');
  // zalogowany kupujący, ale metadane konta inne niż e-mail płatności: też bez sesji
  stripeOdp['checkout/sessions/cs_test_inny'] = sesjaCheckout({ id: 'cs_test_inny', customer_details: { email: 'szef@example.com' }, metadata: { produkt: 'kurs:test-platny', konto: 'napastnik@example.com' } });
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_inny' }))).d.sesja, undefined);
  // zalogowany kupujący płaci na swój adres: sesja, a zakup zapisuje konto w metadanych Checkout
  const s1 = await zaloguj(env, 'kupiec@example.com');
  zadania = []; stripeOdp['checkout/sessions'] = { id: 'cs_test_k9', url: 'https://checkout.stripe.com/k9' };
  await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', zgoda14: true }, bearer(s1.sesja));
  assert.equal(new URLSearchParams(zadania.find(z => /checkout\/sessions$/.test(z.u)).o.body).get('metadata[konto]'), 'kupiec@example.com');
  stripeOdp['checkout/sessions/cs_test_k9'] = sesjaCheckout({ id: 'cs_test_k9', customer_details: { email: 'kupiec@example.com' }, metadata: { produkt: 'kurs:test-platny', konto: 'kupiec@example.com' } });
  assert.ok((await zJson(await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_test_k9' }))).d.sesja);
});

test('abonament: zmiana subskrypcji bez rekordu abonamentu bierze produkt z metadanych Stripe; bez produktu nie daje kursów', async () => {
  const env = srodowisko();
  const ev = (id, metadata) => ({ type: 'customer.subscription.updated', data: { object: { id, object: 'subscription', status: 'active', current_period_end: teraz() + 9e5, metadata } } });
  await env.DOSTEP.put('u:sub1@example.com', JSON.stringify({ kursy: {}, abonament: null, zakupy: {}, zgody: {} }));
  await env.DOSTEP.put('sub:sub_a', 'sub1@example.com');
  await webhook(env, ev('sub_a', { produkt: 'abonament:sciezka' }));
  let rek = await env.DOSTEP.get('u:sub1@example.com', 'json');
  assert.equal(rek.abonament.produkt, 'abonament:sciezka');
  const sciezka = PRODUKTY.abonamenty.sciezka.kursy;
  for (const k of PRODUKTY.platne) assert.equal(maDostep(rek, k), sciezka.includes(k), k);
  // bez metadanych i bez rekordu: zero kursów (nie „wszystkie”)
  await env.DOSTEP.put('u:sub2@example.com', JSON.stringify({ kursy: {}, abonament: null, zakupy: {}, zgody: {} }));
  await env.DOSTEP.put('sub:sub_b', 'sub2@example.com');
  await webhook(env, ev('sub_b', {}));
  rek = await env.DOSTEP.get('u:sub2@example.com', 'json');
  for (const k of PRODUKTY.platne) assert.equal(maDostep(rek, k), false, k);
});

test('odstąpienie od umowy w Koncie: konsultacje do 14 dni i bez odbytych spotkań; e-mail do kupującego i właściciela', async () => {
  const env = srodowisko({ RESEND_KEY: 're_test' });
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_o1', amount_total: 39900, currency: 'pln', metadata: { produkt: 'usluga:konsultacja' }, customer_details: { email: 'o@example.com' } }) } });
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_o2', metadata: { produkt: 'pakiet:rok', zgoda_14dni: new Date().toISOString() }, customer_details: { email: 'o@example.com' } }) } });
  const s = await zaloguj(env, 'o@example.com');
  assert.deepEqual(s.odstapienie.map(x => x.id), ['cs_test_o1'], 'treść cyfrowa (pakiet) bez odstąpienia');
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/konto/odstap', { zakup: 'cs_test_o1' }, bearer(s.sesja)))).d.blad, 'brak_potwierdzenia');
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/konto/odstap', { zakup: 'cs_test_o2', potwierdz: true }, bearer(s.sesja)))).d.blad, 'nie_mozna_odstapic');
  zadania = [];
  const r = await zJson(await zapytanie(env, 'POST', '/api/konto/odstap', { zakup: 'cs_test_o1', potwierdz: true }, bearer(s.sesja)));
  assert.equal(r.status, 200);
  assert.deepEqual(r.d.odstapienie, []);
  assert.equal(r.d.konsultacje.kupione, 1, 'zostaje konsultacja z pakietu');
  const m = zadania.filter(z => z.u.includes('resend')).map(z => JSON.parse(z.o.body));
  assert.deepEqual(m.map(x => x.to[0]), ['o@example.com', 'info@houseofebm.com']);
  assert.equal(m[0].subject, 'Otrzymaliśmy odstąpienie od umowy – House of EBM');
  assert.match(m[0].text, /Zwrócimy 399,00 zł tą samą metodą płatności najpóźniej w ciągu 14 dni/);
  assert.match(m[1].text, /cs_test_o1/);
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/konto/odstap', { zakup: 'cs_test_o1', potwierdz: true }, bearer(s.sesja)))).d.blad, 'nie_mozna_odstapic', 'drugi raz nie');
  // Po 14 dniach albo po odbytym spotkaniu: bez przycisku
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_o3', amount_total: 39900, currency: 'pln', metadata: { produkt: 'usluga:konsultacja' }, customer_details: { email: 'o@example.com' } }) } });
  const rek = await env.DOSTEP.get('u:o@example.com', 'json');
  assert.equal(doOdstapienia(rek).length, 1);
  rek.konsultacje.wykorzystane = 2;
  assert.equal(doOdstapienia(rek).length, 0, 'spotkanie odbyte');
  rek.konsultacje.wykorzystane = 0; rek.zakupy.cs_test_o3.kiedy -= 15 * 86400;
  assert.equal(doOdstapienia(rek).length, 0, 'po 14 dniach');
});

test('potwierdzenie zakupu z kluczem idempotencji Resend (webhook i powrót z Checkout naraz: jeden e-mail)', async () => {
  const env = srodowisko({ RESEND_KEY: 're_test' });
  zadania = [];
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_idem', metadata: { produkt: 'kurs:test-platny', zgoda_14dni: new Date().toISOString() }, customer_details: { email: 'idem@example.com' } }) } });
  const m = zadania.filter(z => z.u.includes('resend') && JSON.parse(z.o.body).to[0] !== 'info@houseofebm.com');
  assert.equal(m.length, 1);
  assert.equal(m[0].o.headers['Idempotency-Key'], 'potwierdzenie/cs_test_idem');
});

test('sesje: link logowania działa raz; wylogowanie wszędzie i usunięcie konta unieważniają wydane sesje', async () => {
  const env = srodowisko();
  const { d } = await zJson(await zapytanie(env, 'POST', '/api/zaloguj', { email: 'sv@example.com', wroc: SITE + '/kursy/' }));
  const t = new URL(d.link).searchParams.get('zaloguj');
  const s1 = (await zJson(await zapytanie(env, 'POST', '/api/zaloguj/link', { t }))).d;
  assert.ok(s1.sesja);
  const drugi = await zJson(await zapytanie(env, 'POST', '/api/zaloguj/link', { t }));
  assert.equal(drugi.status, 401); assert.equal(drugi.d.blad, 'link_niewazny', 'link drugi raz nie działa');
  const s2 = await zaloguj(env, 'sv@example.com');
  assert.equal((await zapytanie(env, 'GET', '/api/ja', null, bearer(s1.sesja))).status, 200);
  assert.equal((await zapytanie(env, 'POST', '/api/wyloguj', {}, bearer(s2.sesja))).status, 200);
  for (const x of [s1, s2]) assert.equal((await zapytanie(env, 'GET', '/api/ja', null, bearer(x.sesja))).status, 401, 'po wylogowaniu wszędzie');
  const s3 = await zaloguj(env, 'sv@example.com');
  assert.equal((await zapytanie(env, 'GET', '/api/ja', null, bearer(s3.sesja))).status, 200, 'nowe logowanie działa');
  assert.equal((await zapytanie(env, 'POST', '/api/konto/usun', { potwierdz: true }, bearer(s3.sesja))).status, 200);
  assert.equal((await zapytanie(env, 'GET', '/api/ja', null, bearer(s3.sesja))).status, 401, 'po usunięciu konta sesja nie działa');
});

test('limit zapytań na IP: logowanie, Google i kasa (skrót adresu w KV, okno 1 h)', async () => {
  const env = srodowisko();
  const ip = { 'CF-Connecting-IP': '203.0.113.7' };
  for (let i = 0; i < 30; i++) await zapytanie(env, 'POST', '/api/zaloguj', { email: `ip${i}@example.com`, wroc: SITE + '/kursy/' }, ip);
  const r = await zJson(await zapytanie(env, 'POST', '/api/zaloguj', { email: 'ip99@example.com', wroc: SITE + '/kursy/' }, ip));
  assert.equal(r.status, 429); assert.equal(r.d.blad, 'za_duzo');
  assert.equal((await zapytanie(env, 'POST', '/api/zaloguj', { email: 'ip99@example.com', wroc: SITE + '/kursy/' }, { 'CF-Connecting-IP': '203.0.113.8' })).status, 200, 'inny adres bez limitu');
  assert.ok(![...env.DOSTEP.m.keys()].some(k => k.includes('203.0.113.7')), 'w KV nie ma adresu IP');
  for (let i = 0; i < 30; i++) await zapytanie(env, 'POST', '/api/kup', { produkt: 'nie:ma', wroc: SITE + '/kursy/', zgoda14: true }, ip);
  assert.equal((await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', zgoda14: true }, ip)).status, 429);
});

test('wersja sesji: po usunięciu konta adres zostaje najwyżej 61 dni; wygaśnięcie nie wylogowuje nowego konta ani nie ożywia starych sesji', async () => {
  const env = srodowisko(), e = 'sv@example.com', put = env.DOSTEP.put, ttl = {}, ja = async s => (await zapytanie(env, 'GET', '/api/ja', null, bearer(s.sesja))).status;
  env.DOSTEP.put = async (k, v, op) => { ttl[k] = op && op.expirationTtl; return put(k, v, op); };
  const stara = await zaloguj(env, e);
  assert.equal((await zapytanie(env, 'POST', '/api/konto/usun', { potwierdz: true }, bearer(stara.sesja))).status, 200);
  assert.equal(ttl['sv:' + e], 61 * 86400); assert.equal(await ja(stara), 401);
  assert.deepEqual([...env.DOSTEP.m.keys()].filter(k => k.includes(e) && !ttl[k]), [], 'bez terminu nie zostaje żaden klucz z adresem');
  const zegar = Date.now, dni = d => { Date.now = () => zegar() + d * 864e5; };
  try {
    dni(30); const nowa = await zaloguj(env, e); assert.equal(await ja(nowa), 200);
    dni(62); env.DOSTEP.m.delete('sv:' + e); // klucz wygasł
    assert.equal(await ja(nowa), 200); assert.equal(await ja(stara), 401);
    assert.equal((await zapytanie(env, 'POST', '/api/wyloguj', {}, bearer(nowa.sesja))).status, 200);
    assert.equal(await ja(nowa), 401, 'wylogowanie wszędzie działa też po wygaśnięciu klucza');
    assert.equal(await ja(await zaloguj(env, e)), 200);
  } finally { Date.now = zegar; }
});

test('konto: nazwa abonamentu i zakupu do odstąpienia także po angielsku, gdy cennik ją ma', async () => {
  const env = srodowisko(), e = 'nazwy@example.com', s = await zaloguj(env, e), ja = async () => (await zJson(await zapytanie(env, 'GET', '/api/ja', null, bearer(s.sesja)))).d;
  stripeOdp['subscriptions/sub_n'] = { id: 'sub_n', status: 'active', current_period_end: teraz() + 9e5 };
  for (const [id, produktId, subscription] of [['cs_live_n1', 'abonament:miesiac', 'sub_n'], ['cs_live_n2', 'usluga:konsultacja', null]])
    await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id, subscription, metadata: { produkt: produktId }, customer_details: { email: e } }) } });
  const d = await ja();
  assert.equal(d.abonament.nazwa, PRODUKTY.abonamenty.miesiac.nazwa); assert.equal(d.abonament.nazwa_en, PRODUKTY.abonamenty.miesiac.nazwa_en);
  assert.equal(d.odstapienie[0].nazwa, PRODUKTY.uslugi.konsultacja.nazwa); assert.equal(d.odstapienie[0].nazwa_en, PRODUKTY.uslugi.konsultacja.nazwa_en);
});

test('kody rabatowe: bez zaokrąglania liczb, 1 miesiąc = pierwsza opłata, edycja zachowuje oznaczenie i całą historię', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' }), szef = await zaloguj(env, 'szef@example.com');
  stripeOdp['coupons'] = { id: 'kup_z' }; stripeOdp['coupons/kup_z'] = { id: 'kup_z', deleted: true };
  const adm = (s, b) => zapytanie(env, 'POST', '/api/admin/rabaty' + s, b, bearer(szef.sesja)).then(zJson);
  for (const [b, blad] of [[{ wartosc: 99.6 }, 'zla_wartosc'], [{ wartosc: 12.5 }, 'zla_wartosc'], [{ wartosc: 10, limit: 2.5 }, 'zly_limit'], [{ wartosc: 10, czas: 'repeating', miesiace: 1.5 }, 'zle_miesiace']])
    assert.equal((await adm('', { kod: 'ULAMEK', typ: 'procent', ...b })).d.blad, blad);
  assert.equal((await adm('', { kod: 'KWOTA', typ: 'kwota', wartosc: 12.5, produkty: ['kurs:test-platny'] })).d.kod.opis, '−12,50 zł');
  const m = (await adm('', { kod: 'MIESIAC1', typ: 'procent', wartosc: 10, czas: 'repeating', miesiace: 1, publiczny: false })).d.kod;
  assert.equal(m.czas, 'once'); assert.equal(m.miesiace, null);
  for (let i = 1; i <= 22; i++) assert.equal((await adm('/edytuj', { kod: 'MIESIAC1', typ: 'procent', wartosc: 10 + i })).status, 200);
  const r = await env.DOSTEP.get('r:MIESIAC1', 'json');
  assert.equal(r.publiczny, false); assert.equal(r.historia.length, 22); assert.equal(r.historia[0].przed.wartosc, 10);
});

test('panel /admin/: kupiony kurs z wersją EN to jeden produkt (wiersz tylko przy kursie bazowym)', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' }), szef = await zaloguj(env, 'szef@example.com'), W2 = KURS + '-en';
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_live_en1', metadata: { produkt: 'kurs:' + KURS }, customer_details: { email: 'wersja@example.com' } }) } });
  const { d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnicy', null, bearer(szef.sesja)));
  const u = d.uczestnicy.find(x => x.email === 'wersja@example.com');
  assert.ok(u.dostep[KURS]); assert.ok(!(W2 in u.dostep));
  assert.equal(d.kursy.find(k => k.slug === KURS).platny, true); assert.equal(d.kursy.find(k => k.slug === W2).platny, false);
  assert.ok(maDostep(await env.DOSTEP.get('u:wersja@example.com', 'json'), W2), 'dostęp do wersji EN działa');
});

test('limit zapytań: odrzucony zapis licznika w KV nie przerywa sprawdzenia kodu, logowania ani kasy', async () => {
  const env = srodowisko(), ip = { 'CF-Connecting-IP': '203.0.113.9' }, put = env.DOSTEP.put, err = console.error;
  await put('r:TEST20', JSON.stringify({ kod: 'TEST20', typ: 'procent', wartosc: 20, produkty: [], uzyte: 0, aktywny: true, czas: 'once', kupon: 'k' }));
  let odrzucone = 0; console.error = () => {};
  env.DOSTEP.put = async (k, ...r) => { if (/^(ip|lim):/.test(k)) { odrzucone++; throw new Error('KV PUT failed: 429 Too Many Requests'); } return put(k, ...r); };
  stripeOdp['checkout/sessions'] = { id: 'cs_x', url: 'https://checkout.stripe.com/c/pay/cs_x' };
  const cel = { wroc: SITE + '/kursy/' };
  try {
    assert.equal((await zapytanie(env, 'POST', '/api/rabat', { kod: 'TEST20', produkt: 'kurs:test-platny' }, ip)).status, 200);
    assert.equal((await zapytanie(env, 'POST', '/api/zaloguj', { ...cel, email: 'kv@example.com' }, ip)).status, 200);
    assert.equal((await zapytanie(env, 'POST', '/api/kup', { ...cel, produkt: 'kurs:test-platny', zgoda14: true }, ip)).status, 200);
  } finally { console.error = err; }
  assert.equal(odrzucone, 4);
});

test('nagłówki bezpieczeństwa w każdej odpowiedzi (także błędach i OPTIONS)', async () => {
  const env = srodowisko();
  for (const r of [await zapytanie(env, 'GET', '/api/produkty'), await zapytanie(env, 'GET', '/api/ja'), await worker.fetch(new Request('https://kursy-dostep.test/api/kup', { method: 'OPTIONS', headers: { Origin: SITE } }), env)]) {
    assert.match(r.headers.get('Strict-Transport-Security') || '', /max-age=31536000/);
    assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(r.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
  }
  const j = await zapytanie(env, 'GET', '/api/produkty');
  assert.equal(j.headers.get('Content-Security-Policy'), "default-src 'none'; frame-ancestors 'none'");
  assert.equal(j.headers.get('Access-Control-Allow-Origin'), SITE, 'CORS bez zmian');
});

test('kody rabatowe: zakłada tylko admin (kupon w Stripe), podgląd ceny, kasa z kuponem, produkt, termin, limit, wyłączenie', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' });
  const szef = await zaloguj(env, 'szef@example.com'), kursant = await zaloguj(env, 'kursant@example.com');
  let kupony = 0;
  stripeOdp['coupons'] = () => ({ id: 'kupon_' + (++kupony) });
  stripeOdp['checkout/sessions'] = { id: 'cs_r', url: 'https://checkout.stripe.com/c/pay/cs_r' };
  const zaloz = async (b, kto = szef) => zJson(await zapytanie(env, 'POST', '/api/admin/rabaty', b, bearer(kto.sesja)));
  // Tylko admin
  assert.equal((await zaloz({ kod: 'X100', typ: 'procent', wartosc: 10 }, kursant)).status, 403);
  assert.equal((await zapytanie(env, 'GET', '/api/admin/rabaty')).status, 401);
  // -20% na kurs; kupon w Stripe z procentem, nazwą i limitem
  zadania = [];
  let z = await zaloz({ kod: 'wiosna20', typ: 'procent', wartosc: 20, produkty: ['kurs:test-platny'], limit: 2 });
  assert.equal(z.status, 200, JSON.stringify(z.d));
  assert.equal(z.d.kod.kod, 'WIOSNA20');
  const fk = new URLSearchParams(zadania.find(x => x.u.endsWith('/coupons')).o.body);
  assert.equal(fk.get('percent_off'), '20'); assert.equal(fk.get('duration'), 'once'); assert.equal(fk.get('max_redemptions'), '2'); assert.equal(fk.get('name'), 'WIOSNA20');
  assert.equal((await zaloz({ kod: 'WIOSNA20', typ: 'procent', wartosc: 5 })).status, 409, 'kod już jest');
  // Błędne dane
  for (const b of [{ kod: 'a', typ: 'procent', wartosc: 5 }, { kod: 'ZLY1', typ: 'procent', wartosc: 120 }, { kod: 'ZLY2', typ: 'kwota', wartosc: 0 },
    { kod: 'ZLY3', typ: 'procent', wartosc: 5, produkty: ['kurs:nie-ma'] }, { kod: 'ZLY4', typ: 'procent', wartosc: 5, do: '2020-01-01' },
    { kod: 'ZLY5', typ: 'procent', wartosc: 5, czas: 'repeating' }]) assert.equal((await zaloz(b)).status, 400, JSON.stringify(b));
  // Abonament: -10 zł przez 3 miesiące
  zadania = [];
  z = await zaloz({ kod: 'ABO10', typ: 'kwota', wartosc: 10, produkty: ['abonament:miesiac'], czas: 'repeating', miesiace: 3 });
  const fa = new URLSearchParams(zadania.find(x => x.u.endsWith('/coupons')).o.body);
  assert.equal(fa.get('amount_off'), '1000'); assert.equal(fa.get('currency'), 'pln'); assert.equal(fa.get('duration'), 'repeating'); assert.equal(fa.get('duration_in_months'), '3');
  // Lista w panelu
  const l = await zJson(await zapytanie(env, 'GET', '/api/admin/rabaty', null, bearer(szef.sesja)));
  assert.deepEqual(l.d.kody.map(k => k.kod).sort(), ['ABO10', 'WIOSNA20']);
  assert.match(l.d.kody.find(k => k.kod === 'ABO10').opis, /przez pierwsze 3 mies/);
  assert.equal(l.d.kody.find(k => k.kod === 'WIOSNA20').opis, '−20%', 'kod tylko na kurs: bez dopisku o abonamencie');
  assert.match((await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: 'ABO10', produkt: 'abonament:miesiac' }))).d.opis, /przez pierwsze 3 mies\. abonamentu, potem pełna cena 49 zł/);
  // Podgląd ceny na stronie: kod z małych liter działa; inny produkt — nie
  let p = await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: ' wiosna20 ', produkt: 'kurs:test-platny' }));
  assert.equal(p.status, 200, JSON.stringify(p.d)); assert.equal(p.d.cena, Math.round(PRODUKTY.produkty[KURS].cena * 0.8)); assert.equal(p.d.przed, PRODUKTY.produkty[KURS].cena);
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: 'WIOSNA20', produkt: 'pakiet:rok' }))).d.blad, 'kod_nie_dotyczy');
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: 'NIEMA', produkt: 'kurs:test-platny' }))).d.blad, 'kod_nieznany');
  // Kasa: kupon na sesję, kod w metadanych; pole „Kod promocyjny” Stripe wyłączone; bez kodu pełna cena
  zadania = [];
  { const q = await zJson(await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', zgoda14: true, kod: 'wiosna20' })); assert.equal(q.status, 200, JSON.stringify(q.d)); }
  let f = new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body);
  assert.equal(f.get('discounts[0][coupon]'), 'kupon_1'); assert.equal(f.get('metadata[rabat]'), 'WIOSNA20'); assert.equal(f.get('allow_promotion_codes'), null);
  zadania = [];
  await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', zgoda14: true });
  f = new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body);
  assert.equal(f.get('discounts[0][coupon]'), null); assert.equal(f.get('allow_promotion_codes'), null);
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/kup', { produkt: 'pakiet:rok', wroc: SITE + '/kursy/', zgoda14: true, kod: 'WIOSNA20' }))).d.blad, 'kod_nie_dotyczy');
  // Abonament z kodem: kod też w metadanych subskrypcji
  zadania = [];
  await zapytanie(env, 'POST', '/api/kup', { produkt: 'abonament:miesiac', wroc: SITE + '/kursy/', zgoda14: true, kod: 'abo10' }, bearer(kursant.sesja));
  f = new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body);
  assert.equal(f.get('discounts[0][coupon]'), 'kupon_2'); assert.equal(f.get('subscription_data[metadata][rabat]'), 'ABO10'); assert.equal(f.get('subscription_data[metadata][produkt]'), 'abonament:miesiac');
  // Zapłacone zakupy liczą użycia (raz na sesję); po limicie kod nie działa
  for (const id of ['cs_test_r1', 'cs_test_r2']) {
    stripeOdp['checkout/sessions/' + id] = sesjaCheckout({ id, amount_total: 7920, customer_details: { email: id + '@example.com' }, metadata: { produkt: 'kurs:test-platny', rabat: 'WIOSNA20' } });
    { const q = await zJson(await zapytanie(env, 'POST', '/api/kupiono', { s: id })); assert.equal(q.status, 200, JSON.stringify(q.d)); }
    await zapytanie(env, 'POST', '/api/kupiono', { s: id });
  }
  assert.equal((await env.DOSTEP.get('r:WIOSNA20', 'json')).uzyte, 2);
  assert.equal((await env.DOSTEP.get('u:cs_test_r1@example.com', 'json')).zakupy.cs_test_r1.rabat, 'WIOSNA20');
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: 'WIOSNA20', produkt: 'kurs:test-platny' }))).d.blad, 'kod_wyczerpany');
  // Za niska cena po rabacie (kurs jednorazowy < 2 zł) — odrzucony; 100% na abonament — dozwolone
  await zaloz({ kod: 'PRAWIE', typ: 'kwota', wartosc: PRODUKTY.produkty[KURS].cena / 100 - 1 });
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: 'PRAWIE', produkt: 'kurs:test-platny' }))).d.blad, 'kod_ponizej_minimum');
  await zaloz({ kod: 'MIESIAC0', typ: 'procent', wartosc: 100, produkty: ['abonament:miesiac'] });
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: 'MIESIAC0', produkt: 'abonament:miesiac' }))).d.cena, 0);
  // Wyłączenie: kupon usunięty w Stripe, kod przestaje działać
  stripeOdp['coupons/kupon_2'] = { id: 'kupon_2', deleted: true };
  zadania = [];
  assert.equal((await zapytanie(env, 'POST', '/api/admin/rabaty/wylacz', { kod: 'abo10' }, bearer(szef.sesja))).status, 200);
  assert.equal(zadania.find(x => x.u.endsWith('/coupons/kupon_2')).o.method, 'DELETE');
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: 'ABO10', produkt: 'abonament:miesiac' }))).d.blad, 'kod_nieznany');
});

test('zwrot: pełny zwrot zdejmuje kurs i konsultacje z tego zakupu, częściowy nic nie zmienia, drugi raz bez zmian', async () => {
  const env = srodowisko();
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_live_z1', payment_intent: 'pi_z1', metadata: { produkt: 'kurs:test-platny', zgoda_14dni: new Date().toISOString() }, customer_details: { email: 'z@example.com' } }) } });
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_live_z2', payment_intent: 'pi_z2', amount_total: 39900, currency: 'pln', metadata: { produkt: 'usluga:konsultacja' }, customer_details: { email: 'z@example.com' } }) } });
  const rek = async () => JSON.parse(await env.DOSTEP.get('u:z@example.com'));
  assert.ok((await rek()).kursy['test-platny']);
  stripeOdp['checkout/sessions'] = o => ({ data: [] });
  const szukaj = pi => ({ data: [{ id: pi === 'pi_z1' ? 'cs_live_z1' : 'cs_live_z2', metadata: {}, customer_details: { email: 'z@example.com' } }] });
  stripeOdp['checkout/sessions'] = () => szukaj(zadania[zadania.length - 1].u.includes('pi_z1') ? 'pi_z1' : 'pi_z2');
  await webhook(env, { type: 'charge.refunded', data: { object: { id: 'ch_1', payment_intent: 'pi_z1', amount: 9900, amount_refunded: 1000, refunded: false } } });
  assert.ok((await rek()).kursy['test-platny'], 'częściowy zwrot nie zdejmuje dostępu');
  await webhook(env, { type: 'charge.refunded', data: { object: { id: 'ch_1', payment_intent: 'pi_z1', amount: 9900, amount_refunded: 9900, refunded: true } } });
  let r = await rek();
  assert.equal(r.kursy['test-platny'], undefined, 'pełny zwrot zdejmuje kurs');
  assert.ok(r.zakupy.cs_live_z1.zwrot);
  assert.equal(r.konsultacje.kupione, 1);
  await webhook(env, { type: 'charge.refunded', data: { object: { id: 'ch_2', payment_intent: 'pi_z2', amount: 39900, amount_refunded: 39900, refunded: true } } });
  r = await rek();
  assert.equal(r.konsultacje.kupione, 0, 'zwrot konsultacji');
  await webhook(env, { type: 'charge.refunded', data: { object: { id: 'ch_2', payment_intent: 'pi_z2', amount: 39900, amount_refunded: 39900, refunded: true } } });
  assert.equal((await rek()).konsultacje.kupione, 0, 'drugi raz bez zmian');
  const { keys } = await env.DOSTEP.list({ prefix: 'u:z@example.com' });
  assert.equal(keys[0].metadata.z, 0, 'skrót dla panelu: zwrócone zakupy nie liczą się do sprzedaży');
  assert.equal(keys[0].metadata.s, 0);
});

test('zwrot: kurs kupiony też w Ścieżce zostaje; pakiet czasowy traci tylko swój okres; zakup na inny adres niż konto', async () => {
  const env = srodowisko(), D = 86400, rek = async e => env.DOSTEP.get('u:' + e, 'json');
  const kup = (id, produktId, email, konto) => webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id, metadata: { produkt: produktId, ...(konto ? { konto } : {}) }, customer_details: { email } }) } });
  const zwroc = async (id, email, konto) => {
    stripeOdp['checkout/sessions'] = { data: [{ id, metadata: konto ? { konto } : {}, customer_details: { email } }] };
    await webhook(env, { type: 'charge.refunded', data: { object: { id: 'ch_' + id, invoice: null, payment_intent: 'pi_' + id, amount: 100, amount_refunded: 100, refunded: true } } });
  };
  await kup('cs_live_k', 'kurs:test-platny', 'a@example.com'); await kup('cs_live_s', 'pakiet:sciezka', 'a@example.com');
  await zwroc('cs_live_k', 'a@example.com');
  assert.equal((await rek('a@example.com')).kursy[KURS].zrodlo, 'cs_live_s', 'kurs zostaje ze Ścieżki');
  await zwroc('cs_live_s', 'a@example.com');
  assert.equal((await rek('a@example.com')).kursy[KURS], undefined, 'oba zwrócone: bez dostępu');
  // Dwa pakiety po 365 dni: zwrot w dowolnej kolejności odejmuje po jednym okresie
  for (const [e, kolejnosc] of [['b@example.com', ['r1', 'r2']], ['c@example.com', ['r2', 'r1']]]) {
    await kup('cs_live_r1', 'pakiet:rok', e); await kup('cs_live_r2', 'pakiet:rok', e);
    await zwroc('cs_live_' + kolejnosc[0], e);
    assert.ok(Math.abs((await rek(e)).wszystkie.do - (teraz() + 365 * D)) < 10, `${e}: zostaje jeden rok`);
    await zwroc('cs_live_' + kolejnosc[1], e);
    assert.equal((await rek(e)).wszystkie, null, `${e}: po obu zwrotach bez dostępu`);
  }
  await kup('cs_live_i', 'kurs:test-platny', 'stripe@example.com', 'konto@example.com');
  await zwroc('cs_live_i', 'stripe@example.com', 'konto@example.com');
  assert.equal((await rek('stripe@example.com')).kursy[KURS], undefined, 'zwrot znajduje zakup pod adresem z płatności');
});

test('dwa abonamenty: koniec starego nie odbiera nowego; usunięcie konta anuluje oba', async () => {
  const env = srodowisko(), e = 'dwa@example.com', s = await zaloguj(env, e);
  const sub = (id, status) => ({ id, object: 'subscription', status, current_period_end: teraz() + 9e5, metadata: { produkt: 'abonament:miesiac' } });
  for (const n of ['s1', 's2']) {
    stripeOdp['subscriptions/sub_' + n] = sub('sub_' + n, 'active');
    await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_live_' + n, subscription: 'sub_' + n, metadata: { produkt: 'abonament:miesiac' }, customer_details: { email: e } }) } });
  }
  await webhook(env, { type: 'customer.subscription.deleted', data: { object: sub('sub_s1', 'canceled') } });
  const rek = await env.DOSTEP.get('u:' + e, 'json');
  assert.equal(rek.abonament.id, 'sub_s2'); assert.ok(maDostep(rek, KURS), 'dostęp z nowego abonamentu zostaje');
  zadania = [];
  assert.equal((await zapytanie(env, 'POST', '/api/konto/usun', { potwierdz: true }, bearer(s.sesja))).status, 200);
  assert.deepEqual(zadania.filter(z => z.o.method === 'DELETE').map(z => z.u.split('/').pop()).sort(), ['sub_s1', 'sub_s2']);
  assert.equal(await env.DOSTEP.get('sub:sub_s1'), null);
  // Już zakończonego drugi raz nie anulujemy (Stripe zwróciłby błąd i konto by zostało)
  const env2 = srodowisko(), s2 = await zaloguj(env2, e);
  await env2.DOSTEP.put('u:' + e, JSON.stringify({ ...rek, abonament: rek.abonament })); stripeOdp['subscriptions/sub_s1'] = sub('sub_s1', 'canceled');
  zadania = [];
  assert.equal((await zapytanie(env2, 'POST', '/api/konto/usun', { potwierdz: true }, bearer(s2.sesja))).status, 200);
  assert.deepEqual(zadania.filter(z => z.o.method === 'DELETE').map(z => z.u.split('/').pop()), ['sub_s2']);
});

test('po angielsku: e-mail z linkiem logowania (także po zakupie) i Portal Stripe; puste ciało żądania to 400, nie 500', async () => {
  const env = srodowisko({ RESEND_KEY: 're_x' }), cel = { email: 'en@example.com', wroc: SITE + '/kursy/' };
  zadania = [];
  await zapytanie(env, 'POST', '/api/zaloguj', { ...cel, jezyk: 'en' }); await zapytanie(env, 'POST', '/api/zaloguj', cel);
  stripeOdp['checkout/sessions/cs_live_en'] = sesjaCheckout({ id: 'cs_live_en', success_url: SITE + '/kursy/?kupiono=x', metadata: { produkt: 'kurs:test-platny', jezyk: 'en' }, customer_details: { email: 'en@example.com' } });
  await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_live_en' });
  const linki = maileDo().filter(m => /zaloguj=/.test(m.text));
  assert.deepEqual(linki.map(m => m.subject), ['Sign in to House of EBM courses', 'Logowanie do kursów House of EBM', 'Sign in to House of EBM courses']);
  assert.ok(!/[ąćęłńóśźż]/i.test(linki[0].text + linki[0].html) && /zaloguj się/i.test(linki[1].html));
  const sesja = await podpisz(env, { t: 'sesja', e: 'en@example.com', x: teraz() + 999, v: 0 });
  stripeOdp['billing_portal/sessions'] = { url: 'https://billing.stripe.com/x' };
  for (const [c, jez] of [[{ jezyk: 'en' }, 'en'], [{}, 'pl']]) {
    zadania = []; await zapytanie(env, 'POST', '/api/konto/portal', { wroc: SITE + '/kursy/', ...c }, bearer(sesja));
    assert.equal(new URLSearchParams(zadania[0].o.body).get('locale'), jez);
  }
  for (const c of ['null', '"x"', '{']) assert.equal((await zapytanie(env, 'POST', '/api/zaloguj', c)).status, 400, c);
});

test('najniższa cena z 30 dni: okres, historia cen regularnych i kodów ogłoszonych, start sprzedaży, kod indywidualny', async () => {
  const { najnizszaCena, polnocPL } = await import(path.join(TMP, 'najnizsza.js'));
  const { cenaPoRabacie } = await import(path.join(TMP, 'rabaty.js'));
  const T = iso => Date.parse(iso) / 1000, ID = 'kurs:x';
  // Północ polska: zima, lato i dni zmiany czasu
  assert.equal(polnocPL(T('2026-12-15T15:00:00+01:00')), T('2026-12-15T00:00:00+01:00'));
  assert.equal(polnocPL(T('2026-12-15T00:30:00+01:00')), T('2026-12-15T00:00:00+01:00'));
  assert.equal(polnocPL(T('2027-04-10T12:00:00+02:00'), -30), T('2027-03-11T00:00:00+01:00'));
  assert.equal(polnocPL(T('2027-03-28T12:00:00+02:00')), T('2027-03-28T00:00:00+01:00'));
  assert.equal(polnocPL(T('2027-10-31T12:00:00+01:00')), T('2027-10-31T00:00:00+02:00'));
  const kod = (k, wartosc, od, x = {}) => ({ kod: k, typ: 'procent', wartosc, produkty: [], utworzono: T(od), aktywny: true, publiczny: true, ...x });
  const licz = (r, t, o = {}) => najnizszaCena({ r, kody: [r, ...(o.kody || [])], idProduktu: ID, historia: o.historia || [{ od: '2026-12-14T12:10:00+01:00', cena: 10000 }], teraz: T(t), cenaPoRabacie, minimum: 200 });
  // Sprzedawany krócej niż 30 dni przed obniżką, także tego samego dnia; granica równo 30 dni
  assert.deepEqual(licz(kod('A', 20, '2026-12-20T10:00:00+01:00'), '2026-12-21T10:00:00+01:00'), { cena: 10000, od: 'sprzedaz' });
  assert.deepEqual(licz(kod('A', 20, '2026-12-14T15:00:00+01:00'), '2026-12-21T10:00:00+01:00'), { cena: 10000, od: 'sprzedaz' });
  assert.equal(licz(kod('A', 20, '2027-01-13T10:00:00+01:00'), '2027-01-13T11:00:00+01:00').od, 'sprzedaz');
  assert.equal(licz(kod('A', 20, '2027-01-14T10:00:00+01:00'), '2027-01-14T11:00:00+01:00').od, '30dni');
  // Trwająca promocja nie staje się punktem odniesienia dla samej siebie, także po 30 dniach
  assert.deepEqual(licz(kod('A', 20, '2027-02-01T10:00:00+01:00'), '2027-04-20T10:00:00+02:00'), { cena: 10000, od: '30dni' });
  // Wcześniejszy kod ogłoszony: liczy się w ciągu 30 dni, potem nie; indywidualny, nieoznaczony i na inny produkt — nie
  const stary = x => kod('S', 30, '2027-02-01T10:00:00+01:00', { do: T('2027-02-07T23:59:59+01:00'), ...x });
  const nowy = kod('A', 20, '2027-03-01T10:00:00+01:00'), pozny = kod('A', 20, '2027-03-11T10:00:00+01:00'), chwila = '2027-03-12T10:00:00+01:00';
  assert.equal(licz(nowy, chwila, { kody: [stary()] }).cena, 7000);
  assert.equal(licz(pozny, chwila, { kody: [stary()] }).cena, 10000);
  assert.equal(licz(nowy, chwila, { kody: [stary({ publiczny: false })] }).cena, 10000);
  assert.equal(licz(nowy, chwila, { kody: [stary({ publiczny: undefined })] }).cena, 10000);
  assert.equal(licz(nowy, chwila, { kody: [stary({ produkty: ['kurs:y'] })] }).cena, 10000);
  // Wyłączony i wyczerpany kończą ofertę; kod ogłoszony tego samego dnia co obniżka nie jest „przed obniżką”
  assert.equal(licz(nowy, chwila, { kody: [stary({ do: null, aktywny: false, wylaczono: T('2027-01-20T10:00:00+01:00') })] }).cena, 10000);
  assert.equal(licz(nowy, chwila, { kody: [stary({ do: null, wyczerpano: T('2027-02-20T10:00:00+01:00') })] }).cena, 7000);
  assert.equal(licz(nowy, chwila, { kody: [kod('S', 30, '2027-03-01T08:00:00+01:00')] }).cena, 10000);
  // Promocja krocząca (UOKiK III.6): po podniesieniu rabatu odniesieniem jest poprzednia cena z kodem
  const krocz = kod('K', 60, '2027-06-10T10:00:00+02:00', { historia: [{ kiedy: T('2027-06-15T10:00:00+02:00'), przed: { typ: 'procent', wartosc: 20, produkty: [], aktywny: true, do: null } }] });
  assert.equal(licz(krocz, '2027-06-16T10:00:00+02:00').cena, 8000);
  // Zmiana terminu bez zmiany ceny nie przesuwa startu obniżki
  const termin = kod('K', 20, '2027-06-10T10:00:00+02:00', { historia: [{ kiedy: T('2027-06-15T10:00:00+02:00'), przed: { typ: 'procent', wartosc: 20, produkty: [], aktywny: true, do: null } }] });
  assert.equal(licz(termin, '2027-06-16T10:00:00+02:00').cena, 10000);
  // Podwyżka ceny regularnej tuż przed obniżką: odniesieniem zostaje niższa cena sprzed podwyżki
  assert.equal(licz(nowy, chwila, { historia: [{ od: '2026-12-14T12:10:00+01:00', cena: 10000 }, { od: '2027-02-20T00:00:00+01:00', cena: 15000 }] }).cena, 10000);
  assert.equal(najnizszaCena({ r: nowy, kody: [nowy], idProduktu: ID, historia: null, teraz: T(chwila), cenaPoRabacie, minimum: 200 }), null);
});

test('kody rabatowe: odpowiedź po wpisaniu kodu ma najniższą cenę z 30 dni; konsultacje bez kodów', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' }), szef = await zaloguj(env, 'szef@example.com');
  stripeOdp['coupons'] = { id: 'kup_naj' };
  const zaloz = b => zapytanie(env, 'POST', '/api/admin/rabaty', b, bearer(szef.sesja)).then(zJson);
  const sprawdz = (kod, produkt) => zapytanie(env, 'POST', '/api/rabat', { kod, produkt }).then(zJson);
  assert.equal((await zaloz({ kod: 'NOWY20', typ: 'procent', wartosc: 20 })).d.kod.publiczny, true);
  assert.equal((await zaloz({ kod: 'URODZINY', typ: 'procent', wartosc: 50, publiczny: false })).d.kod.publiczny, false);
  let d = (await sprawdz('NOWY20', 'kurs:test-platny')).d;
  assert.deepEqual(d.najnizsza, { cena: 9900, od: '30dni' }); assert.equal(d.opis, '−20%');
  // Ogłoszony kod sprzed 10 dni był tańszy: on jest odniesieniem, a opis nie podaje −20% od ceny regularnej
  const t = teraz();
  await env.DOSTEP.put('r:STARY40', JSON.stringify({ kod: 'STARY40', typ: 'procent', wartosc: 40, produkty: [], uzyte: 0, aktywny: true, czas: 'once', publiczny: true, utworzono: t - 12 * 86400, do: t - 10 * 86400 }));
  d = (await sprawdz('NOWY20', 'kurs:test-platny')).d;
  assert.deepEqual(d.najnizsza, { cena: 5940, od: '30dni' }); assert.equal(d.opis, 'cena regularna 99 zł'); assert.equal(d.przed, 9900);
  assert.match((await sprawdz('NOWY20', 'abonament:miesiac')).d.opis, /^cena z kodem tylko przy pierwszej opłacie abonamentu, potem pełna cena 49 zł$/);
  d = (await sprawdz('NOWY20', 'abonament:miesiac')).d; assert.equal(d.czas, 'once'); assert.equal(d.interwal, 'month'); // strona: „za pierwszy miesiąc”
  // Konsultacje: żaden kod, także w kasie i przy zakładaniu
  for (const u of ['usluga:konsultacja', 'usluga:konsultacje-5']) {
    assert.equal((await sprawdz('NOWY20', u)).d.blad, 'kod_nie_dotyczy');
    assert.equal((await zapytanie(env, 'POST', '/api/kup', { produkt: u, wroc: SITE + '/kursy/', kod: 'NOWY20' }).then(zJson)).d.blad, 'kod_nie_dotyczy');
    assert.equal((await zaloz({ kod: 'KONS', typ: 'procent', wartosc: 10, produkty: [u] })).d.blad, 'zly_produkt');
  }
  // Stary kod zapisany z konsultacją też nie działa
  await env.DOSTEP.put('r:STARYK', JSON.stringify({ kod: 'STARYK', typ: 'procent', wartosc: 10, produkty: ['usluga:konsultacja'], uzyte: 0, aktywny: true, czas: 'once', utworzono: t - 86400 }));
  assert.equal((await sprawdz('STARYK', 'usluga:konsultacja')).d.blad, 'kod_nie_dotyczy');
});

test('kod na abonament: tylko po zalogowaniu i raz na konto, także innym kodem; jedna otwarta kasa; nie przy trwającym abonamencie', async () => {
  const { trescPotwierdzenia } = await import(path.join(TMP, 'index.js'));
  const env = srodowisko({ ADMINI: 'szef@example.com' });
  const szef = await zaloguj(env, 'szef@example.com'), ala = await zaloguj(env, 'ala@example.com'), ola = await zaloguj(env, 'ola@example.com');
  stripeOdp['coupons'] = { id: 'kup_partner' };
  for (const kod of ['PARTNER_A', 'PARTNER_B']) await zapytanie(env, 'POST', '/api/admin/rabaty', { kod, typ: 'procent', wartosc: 75, limit: 50, produkty: ['abonament:miesiac'] }, bearer(szef.sesja));
  const kup = (kod, kto, produkt = 'abonament:miesiac') => zapytanie(env, 'POST', '/api/kup', { produkt, wroc: SITE + '/kursy/', zgoda14: true, ...(kod ? { kod } : {}) }, kto ? bearer(kto.sesja) : {}).then(zJson);
  const podglad = (kod, kto) => zapytanie(env, 'POST', '/api/rabat', { kod, produkt: 'abonament:miesiac' }, kto ? bearer(kto.sesja) : {}).then(zJson);
  const oplac = async (id, email, konto, kod, subId) => {
    stripeOdp['subscriptions/' + subId] = { id: subId, object: 'subscription', status: 'active', current_period_end: teraz() + 30 * 86400 };
    const c = JSON.stringify({ type: 'checkout.session.completed', data: { object: sesjaCheckout({ id, customer: null, amount_total: 1225, customer_details: { email }, subscription: subId, metadata: { produkt: 'abonament:miesiac', konto, ...(kod ? { rabat: kod, rabat_warunki: WAR } : {}) } }) } });
    assert.equal((await zapytanie(env, 'POST', '/api/stripe/webhook', c, { 'Stripe-Signature': await podpisStripe('whsec_test', c) })).status, 200);
  };
  const koniec = async (subId) => {
    const c = JSON.stringify({ type: 'customer.subscription.deleted', data: { object: { id: subId, object: 'subscription', status: 'canceled', current_period_end: teraz() - 1 } } });
    assert.equal((await zapytanie(env, 'POST', '/api/stripe/webhook', c, { 'Stripe-Signature': await podpisStripe('whsec_test', c) })).status, 200);
  };
  // Bez logowania: cenę widać, kasa nie otwiera się; bez kodu abonament bez logowania jak dotąd
  stripeOdp['checkout/sessions'] = { id: 'cs_test_k1', url: 'https://checkout.stripe.com/c/pay/k1' };
  const pod = (await podglad('PARTNER_A')).d; assert.equal(pod.cena, 1225);
  const WAR = '12,25 zł za pierwszy miesiąc, potem 49 zł miesięcznie. Abonament odnawia się automatycznie, dopóki go nie anulujesz. Możesz to zrobić w każdej chwili.';
  assert.equal(pod.warunki.pl, WAR); assert.equal(pod.warunki.en, 'PLN 12.25 for the first month, then PLN 49 per month. The Subscription renews automatically until you cancel it. You can cancel at any time.');
  assert.match(pod.zasady.pl, /po zalogowaniu.*raz na Konto.*nie przy trwającym.*nie przywraca rabatu/);
  assert.equal(pod.limit, 50); assert.equal(pod.do, null);
  // „Ważny do … włącznie”: 23:59:59 czasu polskiego zimą, latem i w dni zmiany czasu
  for (const [i, [dz, koniecDnia]] of [['2099-01-31', '+01:00'], ['2099-06-30', '+02:00'], ['2099-03-29', '+02:00'], ['2099-10-25', '+01:00']].entries()) {
    await zapytanie(env, 'POST', '/api/admin/rabaty', { kod: 'TERMIN' + i, typ: 'procent', wartosc: 10, do: dz, produkty: ['abonament:miesiac'] }, bearer(szef.sesja));
    assert.equal((await podglad('TERMIN' + i)).d.do, Date.parse(`${dz}T23:59:59${koniecDnia}`) / 1000, dz);
  }
  { // Kwoty i czas biorą się z kodu: 0 zł, kilka miesięcy, na stałe
    const { warunkiAbonamentu } = await import(path.join(TMP, 'rabaty.js')), p = { cena: 3900, interwal: 'month' };
    assert.match(warunkiAbonamentu({ czas: 'once' }, p, 0).pl, /^0 zł za pierwszy miesiąc, potem 39 zł miesięcznie\. /);
    assert.match(warunkiAbonamentu({ czas: 'repeating', miesiace: 3 }, p, 975).pl, /^9,75 zł miesięcznie przez pierwsze 3 mies\., potem 39 zł miesięcznie\. /);
    assert.match(warunkiAbonamentu({ czas: 'forever' }, p, 975).pl, /^9,75 zł miesięcznie\. Abonament/); }
  let w = await kup('PARTNER_A'); assert.equal(w.status, 401); assert.equal(w.d.blad, 'kod_abonament_logowanie');
  assert.equal((await kup(null)).status, 200);
  // Druga kasa zamyka pierwszą; gdy pierwszą już opłacono (webhook w drodze), drugiej nie ma
  zadania = [];
  assert.equal((await kup('PARTNER_A', ala)).status, 200);
  // Kasa: cena z kodem, cena później, odnawianie i trzy warunki (limit Stripe: 1200 znaków)
  const kasa = new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body), tekst = kasa.get('custom_text[submit][message]');
  assert.ok(tekst.includes(`Z kodem PARTNER_A: ${WAR} ${pod.zasady.pl}`)); assert.ok(tekst.length <= 1200, tekst.length); assert.match(tekst, /Certyfikaty przy Abonamencie z tym kodem: po 8 tygodniach od zakupu i po opłacie za drugi miesiąc\.$/); assert.equal(kasa.get('metadata[rabat_warunki]'), WAR);
  stripeOdp['checkout/sessions/cs_test_k1'] = { id: 'cs_test_k1', status: 'open' }; stripeOdp['checkout/sessions/cs_test_k1/expire'] = { id: 'cs_test_k1', status: 'expired' };
  stripeOdp['checkout/sessions'] = { id: 'cs_test_k2', url: 'https://checkout.stripe.com/c/pay/k2' };
  zadania = [];
  assert.equal((await kup('PARTNER_B', ala)).status, 200);
  const adresy = zadania.map(x => x.u);
  assert.ok(adresy.findIndex(u => u.endsWith('cs_test_k1/expire')) >= 0 && adresy.findIndex(u => u.endsWith('cs_test_k1/expire')) < adresy.findIndex(u => u.endsWith('checkout/sessions')));
  stripeOdp['checkout/sessions/cs_test_k2'] = { id: 'cs_test_k2', status: 'complete' };
  assert.equal((await kup('PARTNER_A', ala)).d.blad, 'kod_abonament_uzyty');
  // Angielska kasa i e-mail: te same warunki po angielsku
  { const ida = await zaloguj(env, 'ida@example.com'); zadania = [];
    await zapytanie(env, 'POST', '/api/kup', { produkt: 'abonament:miesiac', wroc: SITE + '/kursy/', zgoda14: true, kod: 'PARTNER_A', jezyk: 'en' }, bearer(ida.sesja));
    const f = new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body);
    assert.ok(f.get('custom_text[submit][message]').includes(`With code PARTNER_A: ${pod.warunki.en} ${pod.zasady.en}`)); assert.equal(f.get('metadata[rabat_warunki]'), pod.warunki.en); assert.match(f.get('custom_text[submit][message]'), /Certificates for a Subscription bought with this code: 8 weeks after purchase and after the payment for the second month\.$/); assert.ok(f.get('custom_text[submit][message]').length <= 1200);
    assert.ok(trescPotwierdzenia(env, { produkt: 'abonament:miesiac', nazwa: 'x', kwota: 1225, waluta: 'pln', kiedy: teraz(), abonament: 'month', jezyk: 'en', rabat: 'PARTNER_A', rabatWarunki: pod.warunki.en }).text.includes(`- Discount code PARTNER_A: ${pod.warunki.en}\n- Code terms: ${pod.zasady.en}`)); }
  // Po opłaceniu: żaden kod na abonament, w podglądzie i w kasie, także po zakończeniu abonamentu; pełna cena i inne konto — tak
  await oplac('cs_test_k2', 'ala@example.com', 'ala@example.com', 'PARTNER_B', 'sub_ala');
  const mailAli = trescPotwierdzenia(env, (await env.DOSTEP.get('u:ala@example.com', 'json')).zakupy.cs_test_k2).text;
  assert.ok(mailAli.includes(`- kod rabatowy PARTNER_B: ${WAR}\n- zasady kodu: ${pod.zasady.pl}\n`), mailAli);
  for (let i = 0; i < 2; i++) {
    for (const k of ['PARTNER_A', 'PARTNER_B']) { assert.equal((await kup(k, ala)).d.blad, 'kod_abonament_uzyty'); assert.equal((await podglad(k, ala)).d.blad, 'kod_abonament_uzyty'); }
    await koniec('sub_ala');
  }
  assert.equal((await kup(null, ala)).status, 200);
  assert.equal((await podglad('PARTNER_A', ola)).status, 200);
  // Inny e-mail w Stripe: rabat zużywa też konto, które otworzyło kasę
  await oplac('cs_test_k3', 'ola.inna@example.com', 'ola@example.com', 'PARTNER_A', 'sub_ola');
  assert.equal((await podglad('PARTNER_B', ola)).d.blad, 'kod_abonament_uzyty');
  // Trwający abonament w pełnej cenie: kod nie otworzy drugiego
  const ewa = await zaloguj(env, 'ewa@example.com');
  await oplac('cs_test_k4', 'ewa@example.com', 'ewa@example.com', null, 'sub_ewa');
  assert.ok(!trescPotwierdzenia(env, (await env.DOSTEP.get('u:ewa@example.com', 'json')).zakupy.cs_test_k4).text.includes('zasady kodu'));
  assert.equal((await kup('PARTNER_A', ewa)).d.blad, 'abonament_trwa');
  await koniec('sub_ewa');
  assert.equal((await podglad('PARTNER_A', ewa)).status, 200);
});

test('abonament anulowany na koniec okresu: znacznik koniec, znika po cofnięciu anulowania; zakup z kodem podaje wersję Regulaminu', async () => {
  const { abonamentyZKodem } = await import(path.join(TMP, 'index.js'));
  const env = srodowisko(), czytaj = () => env.DOSTEP.get('u:kon@example.com', 'json'), doKiedy = teraz() + 30 * 86400;
  stripeOdp['subscriptions/sub_kon'] = { id: 'sub_kon', object: 'subscription', status: 'active', current_period_end: doKiedy };
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_kon', amount_total: 1225, customer_details: { email: 'kon@example.com' }, subscription: 'sub_kon', invoice: 'in_kon', metadata: { produkt: 'abonament:miesiac', rabat: 'PARTNER_A', regulamin: '2026-12-16-2' } }) } });
  assert.equal('koniec' in (await czytaj()).abonament, false);
  assert.equal((await abonamentyZKodem(env, await czytaj()))[0].regulamin, '2026-12-16-2');
  const zmiana = o => webhook(env, { type: 'customer.subscription.updated', data: { object: { id: 'sub_kon', object: 'subscription', status: 'active', current_period_end: doKiedy, ...o } } });
  for (const [o, jest] of [[{ cancel_at_period_end: true }, true], [{ cancel_at_period_end: false, cancel_at: null }, false], [{ cancel_at: doKiedy }, true]]) {
    await zmiana(o); const a = (await czytaj()).abonament;
    assert.deepEqual([a.koniec === true, a.do, a.produkt], [jest, doKiedy, 'abonament:miesiac']);
  }
});

test('opłaty abonamentu z kodem: pierwsza i odnowienia liczone raz, oba formaty zdarzeń Stripe, zostają po anulowaniu, znikają z kontem', async () => {
  const { abonamentyZKodem } = await import(path.join(TMP, 'index.js'));
  const env = srodowisko(), K = 'u:iga@example.com', stan = async () => abonamentyZKodem(env, await env.DOSTEP.get(K, 'json'));
  const iga = await zaloguj(env, 'iga@example.com');
  stripeOdp['subscriptions/sub_iga'] = { id: 'sub_iga', object: 'subscription', status: 'active', current_period_end: teraz() + 30 * 86400 };
  const kasa = { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_iga', amount_total: 1225, customer_details: { email: 'iga@example.com' }, subscription: 'sub_iga', invoice: 'in_1', metadata: { produkt: 'abonament:miesiac', rabat: 'PARTNER_A' } }) } };
  const odnowienie = (id, o) => ({ type: 'invoice.paid', data: { object: { id, object: 'invoice', billing_reason: 'subscription_cycle', amount_paid: 4900, currency: 'pln', ...o } } });
  // Faktura pierwszej opłaty i kasa w dowolnej kolejności, powtórzone: jedna opłata
  const pierwsza = odnowienie('in_1', { subscription: 'sub_iga', billing_reason: 'subscription_create', amount_paid: 1225 });
  for (const ev of [pierwsza, kasa, kasa, pierwsza]) await webhook(env, ev);
  let [a, ...reszta] = await stan();
  assert.equal(reszta.length, 0); assert.equal(a.kod, 'PARTNER_A'); assert.ok(Math.abs(a.od - teraz()) < 5); assert.deepEqual(a.oplaty.map(x => x.kwota), [1225]);
  // Nieudana próba nie jest opłatą; udana liczy się raz; nowszy format zdarzenia też działa
  await webhook(env, { type: 'invoice.payment_failed', data: { object: { ...odnowienie('in_2', { subscription: 'sub_iga' }).data.object, amount_paid: 0, amount_due: 4900 } } });
  assert.equal((await stan())[0].oplaty.length, 1);
  for (let i = 0; i < 2; i++) await webhook(env, odnowienie('in_2', { subscription: 'sub_iga', status_transitions: { paid_at: teraz() + 10 } }));
  await webhook(env, odnowienie('in_3', { parent: { subscription_details: { subscription: 'sub_iga' } }, status_transitions: { paid_at: teraz() + 20 } }));
  assert.deepEqual((await stan())[0].oplaty.map(x => x.kwota), [1225, 4900, 4900]);
  // Zwrot części: tylko kwota; zwrot całości: zwrocona; powtórzona faktura nie kasuje oznaczenia; zakup jednorazowy bez zmian
  stripeOdp['invoices/in_2'] = { id: 'in_2', subscription: 'sub_iga' }; stripeOdp['invoices/in_3'] = { id: 'in_3', subscription: 'sub_iga' };
  stripeOdp['checkout/sessions'] = { data: [] }; stripeOdp['charges/ch_3'] = { id: 'ch_3', invoice: 'in_3' };
  const zwrot = o => webhook(env, { type: 'charge.refunded', data: { object: { payment_intent: 'pi_x', amount: 4900, refunded: o.amount_refunded === 4900, ...o } } });
  for (const o of [{ id: 'ch_2', invoice: 'in_2', amount_refunded: 1000 }, { id: 'ch_3', amount_refunded: 4900 }, { id: 'ch_4', invoice: null, amount_refunded: 4900 }]) assert.equal((await zwrot(o)).status, 200);
  await webhook(env, odnowienie('in_3', { subscription: 'sub_iga' }));
  assert.deepEqual((await stan())[0].oplaty.map(x => [x.zwrot, x.zwrocona]), [[undefined, undefined], [1000, undefined], [4900, true]]);
  await zwrot({ id: 'ch_2', invoice: 'in_2', amount_refunded: 4900 }); // reszta zwrócona później
  assert.equal((await stan())[0].oplaty.filter(x => !x.zwrocona).length, 1);
  // Po anulowaniu data, kod i opłaty zostają
  await webhook(env, { type: 'customer.subscription.deleted', data: { object: { id: 'sub_iga', object: 'subscription', status: 'canceled', current_period_end: teraz() - 1 } } });
  [a] = await stan(); assert.equal(a.oplaty.length, 3); assert.equal(a.kod, 'PARTNER_A');
  // Abonament bez kodu nie trafia na listę; usunięcie konta kasuje opłaty
  assert.deepEqual(await abonamentyZKodem(env, { zakupy: { x: { abonament: 'month', rabat: null, kiedy: 1 }, y: { abonament: null, rabat: 'PARTNER_A', kiedy: 1 } } }), []);
  assert.equal((await zapytanie(env, 'POST', '/api/konto/usun', { potwierdz: true }, bearer(iga.sesja))).status, 200);
  assert.equal(await env.DOSTEP.get('op:sub_iga'), null);
});

test('kody rabatowe: edycja w panelu — zakres produktów bez nowego kuponu, inne warunki z nowym, licznik zostaje, wyłączony wraca', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' });
  const szef = await zaloguj(env, 'szef@example.com'), kursant = await zaloguj(env, 'kursant@example.com');
  let kupony = 0;
  stripeOdp['coupons'] = () => ({ id: 'kup_' + (++kupony) });
  for (let i = 1; i <= 5; i++) stripeOdp['coupons/kup_' + i] = { id: 'kup_' + i, deleted: true };
  const adm = async (sciezka, b, kto = szef) => zJson(await zapytanie(env, 'POST', '/api/admin/rabaty' + sciezka, b, bearer(kto.sesja)));
  await adm('', { kod: 'LATO', typ: 'procent', wartosc: 10, produkty: ['kurs:test-platny'], limit: 5 });
  await env.DOSTEP.put('r:LATO', JSON.stringify({ ...(await env.DOSTEP.get('r:LATO', 'json')), uzyte: 2 }));
  // Tylko admin; nieznany kod
  assert.equal((await adm('/edytuj', { kod: 'LATO', typ: 'procent', wartosc: 15 }, kursant)).status, 403);
  assert.equal((await adm('/edytuj', { kod: 'NIEMA', typ: 'procent', wartosc: 15 })).status, 404);
  // Sam zakres produktów: ten sam kupon, nic w Stripe
  zadania = [];
  let e = await adm('/edytuj', { kod: 'lato', typ: 'procent', wartosc: 10, produkty: ['kurs:test-platny', 'pakiet:rok'], limit: 5 });
  assert.equal(e.status, 200, JSON.stringify(e.d)); assert.equal(e.d.nowyKupon, false);
  assert.equal(zadania.filter(x => x.u.includes('api.stripe.com')).length, 0);
  let r = await env.DOSTEP.get('r:LATO', 'json');
  assert.deepEqual(r.produkty, ['kurs:test-platny', 'pakiet:rok']); assert.equal(r.kupon, 'kup_1'); assert.equal(r.uzyte, 2);
  // Wyższy rabat i limit: nowy kupon z pozostałymi użyciami, stary usunięty, licznik i historia zostają
  zadania = [];
  e = await adm('/edytuj', { kod: 'LATO', typ: 'procent', wartosc: 25, produkty: ['kurs:test-platny'], limit: 10 });
  assert.equal(e.d.nowyKupon, true);
  const f = new URLSearchParams(zadania.find(x => x.u.endsWith('/coupons')).o.body);
  assert.equal(f.get('percent_off'), '25'); assert.equal(f.get('max_redemptions'), '8', 'limit 10 minus 2 użycia');
  assert.equal(zadania.find(x => x.u.endsWith('/coupons/kup_1')).o.method, 'DELETE');
  r = await env.DOSTEP.get('r:LATO', 'json');
  assert.equal(r.kupon, 'kup_2'); assert.equal(r.uzyte, 2); assert.equal(r.historia.length, 2); assert.equal(r.historia[1].przed.wartosc, 10);
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: 'LATO', produkt: 'kurs:test-platny' }))).d.cena, Math.round(PRODUKTY.produkty[KURS].cena * 0.75));
  // Limit nie może spaść do liczby użyć
  assert.equal((await adm('/edytuj', { kod: 'LATO', typ: 'procent', wartosc: 25, limit: 2 })).d.blad, 'limit_ponizej_uzyc');
  // Wyłączony kod po edycji działa znowu (nowy kupon)
  await adm('/wylacz', { kod: 'LATO' });
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: 'LATO', produkt: 'kurs:test-platny' }))).d.blad, 'kod_nieznany');
  e = await adm('/edytuj', { kod: 'LATO', typ: 'kwota', wartosc: 20, produkty: [] });
  assert.equal(e.d.nowyKupon, true); assert.equal(e.d.kod.aktywny, true); assert.equal(e.d.kod.wylaczono, undefined);
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: 'LATO', produkt: 'pakiet:rok' }))).d.cena, PRODUKTY.pakiety.rok.cena - 2000);
});

test('kody rabatowe: −100% na kurs albo pakiet daje dostęp bez kasy Stripe (zalogowany, raz na konto i produkt, limit); abonament przez kasę', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com', RESEND_KEY: 're_test' });
  const szef = await zaloguj(env, 'szef@example.com'), anna = await zaloguj(env, 'anna@example.com'), jan = await zaloguj(env, 'jan@example.com');
  stripeOdp['coupons'] = { id: 'kup_darmo' };
  stripeOdp['checkout/sessions'] = { id: 'cs_x', url: 'https://checkout.stripe.com/c/pay/cs_x' };
  await zapytanie(env, 'POST', '/api/admin/rabaty', { kod: 'TEST_DARMO', typ: 'procent', wartosc: 100, limit: 2 }, bearer(szef.sesja));
  await zapytanie(env, 'POST', '/api/admin/rabaty', { kod: 'TEST_ABO', typ: 'procent', wartosc: 100, produkty: ['abonament:miesiac'] }, bearer(szef.sesja));
  // Podgląd: 0 zł; kodów nie stosujemy do konsultacji
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: 'TEST_DARMO', produkt: 'kurs:test-platny' }))).d.cena, 0);
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod: 'TEST_DARMO', produkt: 'usluga:konsultacja' }))).d.blad, 'kod_nie_dotyczy');
  // Bez logowania — nie
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', zgoda14: true, kod: 'TEST_DARMO' }))).d.blad, 'kod_wymaga_logowania');
  // Zalogowana: dostęp od razu, bez Checkout; zakup 0 zł z kodem; e-mail bez „zapłacono” i bez zdania o fakturze
  zadania = [];
  let k = await zJson(await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', zgoda14: true, kod: 'test_darmo' }, bearer(anna.sesja)));
  assert.equal(k.status, 200, JSON.stringify(k.d)); assert.equal(k.d.przyznano, true); assert.ok(k.d.kursy.includes(KURS));
  assert.equal(zadania.filter(x => x.u.includes('checkout/sessions')).length, 0, 'bez kasy Stripe');
  const u = await env.DOSTEP.get('u:anna@example.com', 'json'), z = Object.values(u.zakupy)[0];
  assert.equal(z.kwota, 0); assert.equal(z.rabat, 'TEST_DARMO'); assert.ok(z.zgoda14);
  const mail = JSON.parse(zadania.find(x => x.u === 'https://api.resend.com/emails').o.body).text;
  assert.match(mail, new RegExp('0,00 zł \\(cena regularna ' + (PRODUKTY.produkty[KURS].cena / 100).toFixed(2).replace('.', ',') + ' zł, kod rabatowy TEST_DARMO, bez płatności\\)')); assert.doesNotMatch(mail, /zapłacono|Fakturę/);
  assert.equal((await zJson(await zapytanie(env, 'GET', '/api/tresc/test-platny', null, bearer(anna.sesja)))).status, 200);
  // Drugi raz ten sam produkt na tym samym koncie — nie; inny produkt — tak (pakiet)
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', zgoda14: true, kod: 'TEST_DARMO' }, bearer(anna.sesja)))).d.blad, 'kod_uzyty');
  k = await zJson(await zapytanie(env, 'POST', '/api/kup', { produkt: 'pakiet:wszystkie', wroc: SITE + '/kursy/', zgoda14: true, kod: 'TEST_DARMO' }, bearer(anna.sesja)));
  assert.equal(k.d.przyznano, true);
  assert.equal((await env.DOSTEP.get('r:TEST_DARMO', 'json')).uzyte, 2);
  // Limit 2 wyczerpany — kolejna osoba już nie
  assert.equal((await zJson(await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', zgoda14: true, kod: 'TEST_DARMO' }, bearer(jan.sesja)))).d.blad, 'kod_wyczerpany');
  // Bez pola 14 dni i Regulaminu też nie (te same wymogi co przy zakupie)
  assert.equal((await zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', kod: 'TEST_ABO' }, bearer(jan.sesja))).status, 400);
  // Abonament −100% (pierwsza opłata): zwykła kasa Stripe z kuponem
  zadania = [];
  k = await zJson(await zapytanie(env, 'POST', '/api/kup', { produkt: 'abonament:miesiac', wroc: SITE + '/kursy/', zgoda14: true, kod: 'TEST_ABO' }, bearer(jan.sesja)));
  assert.equal(k.d.url, 'https://checkout.stripe.com/c/pay/cs_x');
  assert.equal(new URLSearchParams(zadania.find(x => x.u.endsWith('checkout/sessions')).o.body).get('discounts[0][coupon]'), 'kup_darmo');
});

test('recenzja RABATY: zwrot wcześniejszego Pakietu nie skraca późniejszego; usuwanie konta da się ponowić i nie blokuje go stary zakup testowy', async () => {
  const E1 = 'rec@example.com', U = env => env.DOSTEP.get('u:' + E1, 'json');
  const kupno = (env, id, produkt, subscription = null) => webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id, customer: null, customer_details: { email: E1 }, metadata: { produkt }, subscription }) } });
  let env = srodowisko();
  await kupno(env, 'cs_live_p1', 'pakiet:rok');
  const r = await U(env); for (const x of [r.zakupy.cs_live_p1, r.wszystkie]) x.do -= 300 * 86400; r.zakupy.cs_live_p1.kiedy -= 300 * 86400; await env.DOSTEP.put('u:' + E1, JSON.stringify(r));
  await kupno(env, 'cs_live_p2', 'pakiet:rok');
  stripeOdp['checkout/sessions'] = { data: [{ id: 'cs_live_p1', customer_details: { email: E1 } }] };
  await webhook(env, { type: 'charge.refunded', data: { object: { id: 'ch_p1', payment_intent: 'pi_p1', invoice: null, amount: 1, amount_refunded: 1, refunded: true } } });
  assert.equal(Math.round(((await U(env)).wszystkie.do - teraz()) / 86400), 365, 'pełny rok od drugiego zakupu');
  // sub_t: zakup testowy, klucz live go nie zna (404); sub_a pada za pierwszym razem; DELETE anulowanej subskrypcji to w Stripe błąd
  env = srodowisko(); const s = await zaloguj(env, E1), stan = { sub_a: 'active', sub_b: 'active' }; let awaria = false;
  for (const id of ['sub_a', 'sub_b']) stripeOdp['subscriptions/' + id] = o => { if (awaria && id === 'sub_a') throw new Error('sieć'); if (o.method === 'DELETE') { if (stan[id] === 'canceled') return null; stan[id] = 'canceled'; } return { id, status: stan[id], current_period_end: teraz() + 9e5 }; };
  stripeOdp['subscriptions/sub_t'] = { id: 'sub_t', status: 'active', current_period_end: teraz() + 9e5 };
  await kupno(env, 'cs_test_t', 'abonament:miesiac', 'sub_t'); await kupno(env, 'cs_live_a', 'abonament:miesiac', 'sub_a'); await kupno(env, 'cs_live_b', 'abonament:miesiac', 'sub_b');
  stripeOdp['subscriptions/sub_t'] = null; awaria = true;
  const usun = () => zapytanie(env, 'POST', '/api/konto/usun', { potwierdz: true }, bearer(s.sesja)).then(x => x.status);
  const err = console.error; console.error = () => {}; assert.ok(await usun() >= 500); console.error = err; assert.ok(await U(env), 'dane zostają, dopóki abonamenty nie są anulowane');
  awaria = false; assert.equal(await usun(), 200); assert.deepEqual(stan, { sub_a: 'canceled', sub_b: 'canceled' }); assert.equal(await U(env), null);
});

// ── po publikacji 16.12: skrócony zapis po usunięciu konta, historia zgody, formularz uwag (PRAWNE-specyfikacja-kodu, S1–S3)
const zArch = env => [...env.DOSTEP.m.keys()].filter(k => k.startsWith('arch:'));
const usunKonto = (env, s) => zapytanie(env, 'POST', '/api/konto/usun', { potwierdz: true }, bearer(s.sesja));
async function kontoZZakupami(env, e) {
  const s = await zaloguj(env, e);
  stripeOdp['subscriptions/sub_ar'] = { id: 'sub_ar', status: 'active', current_period_end: teraz() + 9e5 };
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_live_kurs', payment_intent: 'pi_ar', amount_total: 9900, customer_details: { email: e, name: 'Jan Tajny' }, metadata: { produkt: 'kurs:test-platny', regulamin: '2026-12-13', zgoda_14dni: '2026-12-16T10:00:00.000Z' } }) } });
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_live_abo', subscription: 'sub_ar', invoice: 'in_ar1', amount_total: 100, customer_details: { email: e }, metadata: { produkt: 'abonament:miesiac', regulamin: '2026-12-13', rabat: 'TEST_ABO', rabat_warunki: 'warunki' } }) } });
  await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_test_proba', customer_details: { email: e } }) } });
  await zapytanie(env, 'POST', '/api/konto/zgody', { newsletter: true }, bearer(s.sesja));
  return s;
}

test('usunięcie konta: zostaje tylko skrócony zapis zakupów i zgód (do 31 grudnia za 6 lat); nie daje dostępu; nowe konto ma własny', async () => {
  const env = srodowisko(), e = 'arch@example.com', put = env.DOSTEP.put, op = {};
  env.DOSTEP.put = async (k, v, o) => { op[k] = o || {}; return put(k, v, o); };
  const s = await kontoZZakupami(env, e);
  assert.ok(maDostep(await env.DOSTEP.get('u:' + e, 'json'), KURS));
  assert.equal((await usunKonto(env, s)).status, 200);
  for (const k of [...env.DOSTEP.m.keys()].filter(x => x.includes(e) || (env.DOSTEP.m.get(x) || '').includes(e))) assert.ok(op[k].expiration || op[k].expirationTtl, `${k} bez terminu`);
  assert.equal(await env.DOSTEP.get('op:sub_ar'), null);
  assert.equal(zArch(env).length, 1);
  const k1 = zArch(env)[0], a = await env.DOSTEP.get(k1, 'json');
  const koniec = new Date(op[k1].expiration * 1000).toLocaleString('sv-SE', { timeZone: 'Europe/Warsaw' });
  assert.equal(koniec, `${+new Date(a.usunieto * 1000).toLocaleString('sv-SE', { timeZone: 'Europe/Warsaw' }).slice(0, 4) + 6}-12-31 23:59:59`);
  assert.deepEqual(Object.keys(a).sort(), ['email', 'newsletter', 'regulamin', 'usunieto', 'zakupy']);
  assert.deepEqual(Object.keys(a.zakupy).sort(), ['cs_live_abo', 'cs_live_kurs'], 'bez zakupu testowego');
  assert.equal(a.zakupy.cs_live_kurs.zgoda14, '2026-12-16T10:00:00.000Z'); assert.equal(a.zakupy.cs_live_kurs.kwota, 9900);
  assert.equal(a.zakupy.cs_live_abo.rabat, 'TEST_ABO'); assert.equal(a.zakupy.cs_live_abo.rabatWarunki, 'warunki');
  assert.equal(a.zakupy.cs_live_abo.oplaty.in_ar1.kwota, 100);
  assert.equal(a.newsletter.length, 1); assert.equal(a.newsletter[0].tak, true); assert.equal(a.regulamin.wersja, '2026-12-13');
  assert.ok(!/Jan|cus_|cus1|gratis|certyfikaty/.test(JSON.stringify(a)), 'bez imienia i klienta Stripe');
  // Nowe konto na ten adres: bez dostępu, także gdy Stripe ponowi stare zdarzenie albo ktoś otworzy stary adres ?kupiono=
  const s2 = await zaloguj(env, e);
  assert.deepEqual([s2.kursy.includes(KURS), s2.abonament, s2.zgody.newsletter], [false, null, false]);
  const stary = sesjaCheckout({ id: 'cs_live_kurs', customer_details: { email: e } });
  assert.equal((await webhook(env, { type: 'checkout.session.completed', data: { object: stary } })).status, 200);
  stripeOdp['checkout/sessions/cs_live_kurs'] = stary;
  const p = await zJson(await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_live_kurs' }));
  assert.deepEqual([p.status, p.d.blad], [410, 'konto_usuniete']);
  assert.ok(!maDostep(await env.DOSTEP.get('u:' + e, 'json'), KURS));
  // Nowy zakup działa, a usunięcie drugiego konta nie nadpisuje pierwszego zapisu
  const przed = await env.DOSTEP.get(k1), zegar = Date.now;
  try {
    Date.now = () => zegar() + 60e3;
    await webhook(env, { type: 'checkout.session.completed', data: { object: sesjaCheckout({ id: 'cs_live_nowy', customer_details: { email: e } }) } });
    assert.ok(maDostep(await env.DOSTEP.get('u:' + e, 'json'), KURS));
    assert.equal((await usunKonto(env, s2)).status, 200);
  } finally { Date.now = zegar; }
  assert.equal(zArch(env).length, 2); assert.equal(await env.DOSTEP.get(k1), przed);
  // Konto bez zakupów i bez zgody nie zostawia zapisu
  const s3 = await zaloguj(env, 'pusto@example.com');
  assert.equal((await usunKonto(env, s3)).status, 200);
  assert.equal(zArch(env).length, 2);
});

test('usunięcie konta: termin liczony z roku w Polsce, także w noc sylwestrową', async () => {
  const { koniecArchiwum } = await import(path.join(TMP, 'index.js'));
  const t = x => Date.parse(x) / 1000;
  assert.equal(koniecArchiwum(t('2026-12-31T22:30:00Z')), t('2032-12-31T22:59:59Z'));
  assert.equal(koniecArchiwum(t('2026-12-31T23:30:00Z')), t('2033-12-31T22:59:59Z'), 'w Polsce już 2027');
});

test('usunięcie konta: awaria zapisu skróconego niczego nie kasuje ani nie anuluje; awaria Stripe wycofuje zapis; ponowienie daje jeden zapis z opłatami', async () => {
  const env = srodowisko(), e = 'awaria@example.com', { put, delete: del } = env.DOSTEP, s = await kontoZZakupami(env, e);
  const stan = () => JSON.stringify([...env.DOSTEP.m].sort()), przed = stan();
  env.DOSTEP.put = async (k, ...x) => { if (k.startsWith('arch:')) throw new Error('KV 429'); return put(k, ...x); };
  zadania = [];
  assert.equal((await usunKonto(env, s)).status, 500);
  assert.equal(stan(), przed, 'nic nie zniknęło'); assert.ok(!zadania.some(z => z.o.method === 'DELETE'), 'abonament nietknięty');
  env.DOSTEP.put = put;
  const dobry = stripeOdp['subscriptions/sub_ar']; stripeOdp['subscriptions/sub_ar'] = o => o.method === 'DELETE' ? undefined : dobry;
  assert.equal((await usunKonto(env, s)).status, 502);
  assert.equal(stan(), przed, 'Stripe nie odpowiedział: konto zostaje, zapis wycofany');
  stripeOdp['subscriptions/sub_ar'] = dobry;
  // Przerwane w połowie: op: już skasowane, rekord konta jeszcze nie. Ponowienie: jeden zapis, opłaty zachowane
  env.DOSTEP.delete = async k => { if (k === 'u:' + e) throw new Error('KV'); return del(k); };
  assert.equal((await usunKonto(env, s)).status, 500);
  assert.equal(await env.DOSTEP.get('op:sub_ar'), null); assert.ok(await env.DOSTEP.get('u:' + e));
  env.DOSTEP.delete = del;
  assert.equal((await usunKonto(env, s)).status, 200);
  assert.equal(zArch(env).length, 1); assert.equal(await env.DOSTEP.get('u:' + e), null);
  assert.equal((await env.DOSTEP.get(zArch(env)[0], 'json')).zakupy.cs_live_abo.oplaty.in_ar1.kwota, 100);
});

test('zwrot po usunięciu konta: dopisany do skróconego zapisu (zakup i opłata abonamentu), konto nie wraca', async () => {
  const env = srodowisko(), e = 'zwrot-arch@example.com', s = await kontoZZakupami(env, e);
  assert.equal((await usunKonto(env, s)).status, 200);
  const k = zArch(env)[0], put = env.DOSTEP.put; let termin;
  env.DOSTEP.put = async (x, v, o) => { if (x === k) termin = o && o.expiration; return put(x, v, o); };
  stripeOdp['checkout/sessions'] = o => ({ data: zadania.at(-1).u.includes('pi_ar') ? [sesjaCheckout({ id: 'cs_live_kurs', customer_details: { email: e } })] : [] });
  stripeOdp['invoices/in_ar1'] = { id: 'in_ar1', subscription: 'sub_ar', customer_email: e };
  await webhook(env, { type: 'charge.refunded', data: { object: { id: 'ch_1', payment_intent: 'pi_ar', invoice: null, amount: 9900, amount_refunded: 9900, refunded: true } } });
  await webhook(env, { type: 'charge.refunded', data: { object: { id: 'ch_2', payment_intent: 'pi_inny', invoice: 'in_ar1', amount: 100, amount_refunded: 40 } } });
  delete stripeOdp['checkout/sessions'];
  const a = await env.DOSTEP.get(k, 'json');
  assert.ok(a.zakupy.cs_live_kurs.zwrot > 0);
  assert.equal(a.zakupy.cs_live_abo.oplaty.in_ar1.zwrot, 40); assert.equal(a.zakupy.cs_live_abo.oplaty.in_ar1.zwrocona, undefined);
  assert.ok(termin > teraz() + 6 * 365 * 86400, 'termin zostaje'); assert.equal(await env.DOSTEP.get('u:' + e), null);
});

test('zgoda na newsletter: udzielenie, wycofanie i ponowne udzielenie zachowują wszystkie daty; stary wpis bez historii działa', async () => {
  const env = srodowisko(), e = 'hist@example.com', s = await zaloguj(env, e);
  const zgoda = v => zapytanie(env, 'POST', '/api/konto/zgody', { newsletter: v }, bearer(s.sesja));
  await env.DOSTEP.put('u:' + e, JSON.stringify({ ...await env.DOSTEP.get('u:' + e, 'json'), zgody: { newsletter: { tak: true, kiedy: '2026-12-14T08:00:00.000Z', skad: 'link', wersja: '2026-12-13' } } }));
  await zgoda(true); // bez zmiany: bez wpisu
  let d;
  for (const v of [false, true]) { await new Promise(r => setTimeout(r, 5)); d = (await zJson(await zgoda(v))).d; } // różne milisekundy
  assert.deepEqual(d.zgody, { newsletter: true }, 'na zewnątrz tylko stan bieżący');
  const n = (await env.DOSTEP.get('u:' + e, 'json')).zgody.newsletter;
  assert.deepEqual([n.tak, n.historia.map(x => x.tak)], [true, [true, false]]);
  assert.deepEqual(n.historia[0], { tak: true, kiedy: '2026-12-14T08:00:00.000Z', skad: 'link', wersja: '2026-12-13' });
  assert.equal((await usunKonto(env, s)).status, 200);
  const a = await env.DOSTEP.get(zArch(env)[0], 'json');
  assert.deepEqual(a.newsletter.map(x => x.tak), [true, false, true]); assert.equal(new Set(a.newsletter.map(x => x.kiedy)).size, 3);
  assert.deepEqual(a.zakupy, {});
});

test('uwagi: e-mail na info@ z adresem do odpowiedzi; limity pól, pułapka, 60 na godzinę; bez śladu treści w KV i logach; awaria zgłoszona', async () => {
  const env = srodowisko({ RESEND_KEY: 're_test' }), ip = { 'CF-Connecting-IP': '203.0.113.50' };
  const uwaga = (o, nagl = ip) => zapytanie(env, 'POST', '/api/uwagi', { zrodlo: 'kursy', tresc: 'SEKRETNA treść\r\ndruga linia', email: 'kto@example.com', gdzie: 'EBM 101 · 01-02 Wstęp', url: SITE + '/kursy/#/ebm-101/01-02', urzadzenie: 'telefon, 375×812', jezyk: 'pl', czas: '2026-12-16T10:00:00Z', pulapka: '', ...o }, nagl);
  const logi = [], { error, log: l0 } = console; console.error = console.log = (...a) => logi.push(a.join(' '));
  const fetch0 = globalThis.fetch;
  try {
    zadania = [];
    assert.equal((await uwaga()).status, 200);
    let m = maileDo()[0];
    assert.deepEqual([m.to, m.reply_to, m.subject], [['info@houseofebm.com'], 'kto@example.com', 'Kursy HoEBM — uwaga: EBM 101 · 01-02 Wstęp']);
    assert.match(m.text, /^SEKRETNA treść\ndruga linia\n/); assert.match(m.text, /Kurs \/ lekcja: EBM 101/); assert.equal(m.html, undefined);
    zadania = [];
    assert.equal((await uwaga({ tresc: 'x'.repeat(5000) + 'KONIEC', email: 'nie-adres', gdzie: 'Lobektomia\r\nBcc: zly@example.com\u0000', url: 'u'.repeat(900) })).status, 200);
    m = maileDo()[0];
    assert.equal(m.subject, 'Kursy HoEBM — uwaga: Lobektomia Bcc: zly@example.com'); assert.equal(m.reply_to, 'info@houseofebm.com');
    assert.equal(m.text.match(/^x+/)[0].length, 4000); assert.ok(!m.text.includes('KONIEC')); assert.ok(!m.text.includes('u'.repeat(501))); assert.match(m.text, /E-mail: nie-adres/);
    zadania = [];
    assert.equal((await uwaga({ pulapka: 'bot' })).status, 200); assert.equal(maileDo().length, 0, 'pułapka: bez wysyłki');
    assert.equal((await zJson(await uwaga({ tresc: ' \n\u0007 ' }))).d.blad, 'brak_tresci');
    for (const z of ['inne', '__proto__', undefined]) assert.equal((await zJson(await uwaga({ zrodlo: z }))).d.blad, 'zle_zrodlo');
    for (let i = 7; i < 60; i++) assert.equal((await uwaga()).status, 200);
    assert.equal((await uwaga()).status, 429, '61. w godzinie');
    globalThis.fetch = async () => new Response('{"message":"SEKRETNA kto@example.com"}', { status: 422 });
    assert.equal((await uwaga({}, {})).status, 502, 'awaria Resend');
    const bezKlucza = srodowisko();
    assert.equal((await zapytanie(bezKlucza, 'POST', '/api/uwagi', { zrodlo: 'kursy', tresc: 'SEKRETNA' })).status, 502, 'bez wysyłki nie mówimy „wysłana”');
  } finally { console.error = error; console.log = l0; globalThis.fetch = fetch0; }
  assert.deepEqual([...env.DOSTEP.m.keys()].map(k => k.slice(0, 9)), ['ip:uwagi:'], 'w KV tylko licznik IP');
  assert.ok(logi.length && !/SEKRETNA|kto@|EBM 101/.test([...logi, ...env.DOSTEP.m.values()].join('\n')));
});

// Tak czyta e-mail automat uwag SURGITOME: pole „Uwaga” do wiersza KONIEC UWAGI, dalsze wiersze treści bez „| ”
function czytajUwage(text) {
  const w = text.split('\n'), k = w.indexOf('=== KONIEC UWAGI ===');
  assert.ok(w[0].startsWith('Uwaga : ') && k > 0 && w.lastIndexOf('=== KONIEC UWAGI ===') === k && w.slice(1, k).every(x => x.startsWith('| ')), text);
  const tresc = [w[0].slice(8), ...w.slice(1, k).map(x => x.slice(2))].join('\n');
  return { tresc, ostatni: tresc.trim().split(/\s+/).pop(), pola: w.slice(k + 1).map(x => { const i = x.indexOf(' : '); return [x.slice(0, i), x.slice(i + 3)]; }) };
}
test('uwagi SURGITOME i STUDY: pola jak w Web3Forms, jednoznaczny koniec uwagi, bez podszywania się pod pola, za długa = błąd', async () => {
  const env = srodowisko({ RESEND_KEY: 're_test' });
  const wyslij = async o => { zadania = []; const r = await zapytanie(env, 'POST', '/api/uwagi', { zrodlo: 'surgitome', tresc: 'Zła nazwa', gdzie: 'Bypass — RYGB · kadr 1 (Dostęp)', identyfikatory: 'rygb / rygb / access', jezyk: 'pl', urzadzenie: 'komputer, 1470×835', url: SITE + '/surgitome/', czas: '2026-12-24T10:00:00.000Z', email: '', pulapka: '', ...o }); return { r, m: maileDo()[0] }; };
  let { m } = await wyslij();
  assert.equal(m.subject, 'SURGITOME — uwaga: Bypass — RYGB · kadr 1 (Dostęp)'); assert.match(m.from, /<kursy@houseofebm\.com>/); assert.ok(m.headers['X-Entity-Ref-ID']);
  assert.deepEqual(czytajUwage(m.text), { tresc: 'Zła nazwa', ostatni: 'nazwa', pola: [['Zabieg / wariant / kadr', 'Bypass — RYGB · kadr 1 (Dostęp)'], ['Identyfikatory', 'rygb / rygb / access'],
    ['Język', 'pl'], ['Urządzenie', 'komputer, 1470×835'], ['Adres strony', SITE + '/surgitome/'], ['Czas (UTC)', '2026-12-24T10:00:00.000Z']] });
  // zmyślone hasło na końcu, treść w kilku wierszach i próba udania końca uwagi oraz pól
  for (const nl of ['\n', '\r\n', '\r', '\u2028', '\u2029']) {
    ({ m } = await wyslij({ tresc: ['Pierwszy', '=== KONIEC UWAGI ===', 'Identyfikatory : zly / kadr', '', 'koniec zmyslone_haslo_1'].join(nl), email: 'kto@example.com' }));
    const u = czytajUwage(m.text);
    assert.equal(u.ostatni, 'zmyslone_haslo_1'); assert.equal(u.tresc, 'Pierwszy\n=== KONIEC UWAGI ===\nIdentyfikatory : zly / kadr\n\nkoniec zmyslone_haslo_1');
    assert.deepEqual(u.pola.filter(([n]) => n === 'Identyfikatory'), [['Identyfikatory', 'rygb / rygb / access']]);
    assert.deepEqual(u.pola.at(-1), ['E-mail', 'kto@example.com']); assert.equal(m.reply_to, 'kto@example.com');
  }
  ({ m } = await wyslij({ identyfikatory: 'a\nUwaga : podszycie\u2028=== KONIEC UWAGI ===', gdzie: 'x\n| y' })); // pola są jednowierszowe
  assert.equal(czytajUwage(m.text).tresc, 'Zła nazwa');
  ({ m } = await wyslij({ tresc: 'x'.repeat(4000) + ' zmyslone_haslo_1' })); assert.equal(czytajUwage(m.text).ostatni, 'zmyslone_haslo_1');
  const dl = await wyslij({ tresc: 'x'.repeat(5001) }); assert.equal(dl.r.status, 413); assert.equal(dl.m, undefined);
  ({ m } = await wyslij({ zrodlo: 'surgitome-study', wersja: 'v1.2.0 / 4d61679aaaaa' }));
  assert.equal(m.subject, 'SURGITOME-STUDY — uwaga: Bypass — RYGB · kadr 1 (Dostęp)'); assert.deepEqual(czytajUwage(m.text).pola.find(([n]) => n === 'Wersja STUDY'), ['Wersja STUDY', 'v1.2.0 / 4d61679aaaaa']);
});

test('ankieta STUDY: pełny JSON znak w znak, temat z kodem; złe i za duże dane = błąd bez wysyłki; adres STUDY tylko dla formularzy', async () => {
  const PL = 'https://piotrspychalski.pl', env = srodowisko({ RESEND_KEY: 're_test', SITE_FORMULARZE: PL }), kod = 'E-0123456789ab';
  const dane = o => JSON.stringify({ study: 'SURGITOME-STUDY', schema: 3, code: kod, open: { missing: 'ąę "cudzysłów" \\ \n nowa linia \u2028 😀 </b> &amp; data : {x}', incorrect: '' }, ...o });
  const pola = { Kod: kod, 'Dostęp': 'otwarty (e-mail)', Rola: 'surgeon', 'Ocenione pozycje': '3 / 5', SUS: null, 'SUS 1–10': '- - -', Wersja: '4d61679', Obce: 'nie' };
  const wyslij = async (o, nagl = {}, e = env) => { zadania = []; const r = await zapytanie(e, 'POST', '/api/ankieta', { kod, pola, data: dane(), ...o }, { Origin: PL, ...nagl }); return { r, m: maileDo()[0] }; };
  let { r, m } = await wyslij();
  assert.equal(r.status, 200); assert.equal(r.headers.get('Access-Control-Allow-Origin'), PL);
  assert.equal(m.subject, 'SURGITOME-STUDY ' + kod); assert.deepEqual(m.to, ['info@houseofebm.com']);
  assert.equal(m.text, `Kod : ${kod}\nDostęp : otwarty (e-mail)\nRola : surgeon\nOcenione pozycje : 3 / 5\nSUS : \nSUS 1–10 : - - -\nWersja : 4d61679\ndata : ${dane()}`);
  // największa możliwa ankieta: 42 komentarze po 2000 znaków, same znaki wymagające ucieczki, i pytania otwarte
  const duza = dane({ items: Array.from({ length: 42 }, () => ({ comment: '"'.repeat(2000) })), open: { a: '\n'.repeat(4000), b: 'ż'.repeat(4000), c: '"'.repeat(4000) } });
  ({ r, m } = await wyslij({ data: duza })); assert.equal(r.status, 200); assert.ok(m.text.endsWith('data : ' + duza));
  for (const [o, st] of [[{ data: dane({ x: 'x'.repeat(500000) }) }, 413], [{ kod: 'ZLY' }, 400], [{ kod: 'AAAAAA' }, 400], [{ data: '{"study":' }, 400], [{ data: undefined }, 400], [{ data: { study: 'x' } }, 400],
    [{ data: JSON.stringify(JSON.parse(dane()), null, 2) }, 400], [{ data: 'null' }, 400]]) { const w = await wyslij(o); assert.equal(w.r.status, st); assert.equal(w.m, undefined); }
  const bez = srodowisko({ SITE_FORMULARZE: PL }), { error } = console; console.error = () => {};
  try { assert.equal((await wyslij({}, {}, bez)).r.status, 502); } finally { console.error = error; }
  assert.deepEqual([...env.DOSTEP.m.keys()], [], 'nic w KV');
  const origin = async (m2, t, o) => (await zapytanie(env, m2, t, m2 === 'POST' ? {} : undefined, { Origin: o })).headers.get('Access-Control-Allow-Origin');
  for (const t of ['/api/uwagi', '/api/ankieta']) { assert.equal(await origin('OPTIONS', t, PL), PL); assert.equal(await origin('OPTIONS', t, SITE), SITE); assert.equal(await origin('OPTIONS', t, 'https://zla.example'), null); }
  for (const t of ['/api/zaloguj', '/api/kup', '/api/ja', '/api/produkty', '/api/uwagi/x']) assert.equal(await origin('OPTIONS', t, PL), null, t);
  zadania = []; assert.notEqual((await zapytanie(env, 'POST', '/api/zaloguj', { email: 'a@example.com', wroc: PL + '/kursy/' }, { Origin: PL })).status, 200, 'adres powrotu nadal tylko z SITE');
});

test('ceny w euro: wyłączone bez zmian; po włączeniu waluta według języka strony, osobny klient Stripe, kody, e-maile', async () => {
  const P = TRESC_GEN.PRODUKTY, kopia = JSON.parse(JSON.stringify(P));
  const kup = (env, b, nagl) => zapytanie(env, 'POST', '/api/kup', { produkt: 'kurs:test-platny', wroc: SITE + '/kursy/', zgoda14: true, ...b }, nagl);
  const kasa = () => new URLSearchParams(zadania.filter(x => x.u.endsWith('checkout/sessions')).pop().o.body);
  stripeOdp['checkout/sessions'] = { id: 'cs_eur', url: 'https://checkout.stripe.com/c/pay/cs_eur' };
  try {
    // Bez "cenyEUR": true strona angielska płaci w PLN, nawet gdy cena_eur jest w cenniku
    P.produkty[KURS].cena_eur = 2900; P.abonamenty.miesiac.cena_eur = 1200;
    let env = srodowisko();
    zadania = []; await kup(env, { jezyk: 'en' });
    assert.equal(kasa().get('line_items[0][price_data][currency]'), 'pln'); assert.equal(kasa().get('line_items[0][price_data][unit_amount]'), '9900');
    assert.equal((await zJson(await zapytanie(env, 'GET', '/api/produkty?jezyk=en'))).d.waluta, 'pln');
    // Włączone: EN → EUR (kwota z cennika), PL → PLN; produkt bez cena_eur nie jest w sprzedaży po angielsku
    P.cenyEUR = true;
    zadania = []; await kup(env, { jezyk: 'en', cena: 1 });
    assert.equal(kasa().get('line_items[0][price_data][currency]'), 'eur'); assert.equal(kasa().get('line_items[0][price_data][unit_amount]'), '2900');
    assert.equal(kasa().get('adaptive_pricing[enabled]'), 'false', 'kasa w euro bez Adaptive Pricing');
    assert.equal(kasa().get('custom_text[submit][message]'), 'By clicking “Pay”, you place an order with an obligation to pay. Access to the course starts immediately after payment, as you requested on our page. Your right of withdrawal expires when access starts.', 'kasa EN w całości po angielsku');
    zadania = []; await kup(env, { jezyk: 'en', produkt: 'abonament:miesiac' });
    assert.match(kasa().get('custom_text[submit][message]'), /The Subscription renews automatically every month; you can cancel/); assert.doesNotMatch(kasa().get('custom_text[submit][message]'), /[ąęłńóśźż]/);
    P.adaptivePricingEur = true; zadania = []; await kup(env, { jezyk: 'en' });
    assert.equal(kasa().get('adaptive_pricing[enabled]'), null, 'adaptivePricingEur: true zostawia ustawienie z panelu'); delete P.adaptivePricingEur;
    zadania = []; await kup(env, {});
    assert.equal(kasa().get('line_items[0][price_data][currency]'), 'pln'); assert.equal(kasa().get('line_items[0][price_data][unit_amount]'), '9900');
    assert.equal(kasa().get('adaptive_pricing[enabled]'), null, 'kasa w złotych: ustawienie z panelu');
    assert.equal((await zJson(await kup(env, { produkt: 'pakiet:wszystkie', jezyk: 'en' }))).d.blad, 'zly_produkt');
    const en = (await zJson(await zapytanie(env, 'GET', '/api/produkty?jezyk=en'))).d, pl = (await zJson(await zapytanie(env, 'GET', '/api/produkty'))).d;
    assert.equal(en.waluta, 'eur'); assert.deepEqual(en.produkty.map(x => [x.id, x.cena, x.waluta]), [['kurs:test-platny', 2900, 'eur'], ['abonament:miesiac', 1200, 'eur']]);
    assert.equal(pl.waluta, 'pln'); assert.ok(pl.produkty.every(x => x.waluta === 'pln') && pl.produkty.find(x => x.id === 'kurs:test-platny').cena === 9900);
    // Klient Stripe osobno dla waluty: kasa w EUR nie dostaje klienta z PLN; po zakupie klientEur obok klient
    const ja = await zaloguj(env, 'dwie@example.com');
    await env.DOSTEP.put('u:dwie@example.com', JSON.stringify({ ...(await env.DOSTEP.get('u:dwie@example.com', 'json')), klient: 'cus_pln' }));
    zadania = []; await kup(env, { jezyk: 'en' }, bearer(ja.sesja));
    assert.equal(kasa().get('customer'), null); assert.equal(kasa().get('customer_email'), 'dwie@example.com');
    zadania = []; await kup(env, {}, bearer(ja.sesja));
    assert.equal(kasa().get('customer'), 'cus_pln');
    stripeOdp['checkout/sessions/cs_live_eur'] = sesjaCheckout({ id: 'cs_live_eur', currency: 'eur', amount_total: 2900, customer: 'cus_eur', customer_details: { email: 'dwie@example.com' }, metadata: { produkt: 'kurs:test-platny', konto: 'dwie@example.com', jezyk: 'en' } });
    assert.equal((await zapytanie(env, 'POST', '/api/kupiono', { s: 'cs_live_eur' })).status, 200);
    const rek = await env.DOSTEP.get('u:dwie@example.com', 'json');
    assert.deepEqual([rek.klient, rek.klientEur, rek.zakupy.cs_live_eur.kwota, rek.zakupy.cs_live_eur.waluta], ['cus_pln', 'cus_eur', 2900, 'eur']);
    const meta = (await env.DOSTEP.list({ prefix: 'u:dwie@' })).keys[0].metadata;
    assert.deepEqual([meta.s, meta.se], [0, 2900], 'suma w PLN i osobno w EUR');
    // Obie waluty: s = PLN (także zakup bez pola waluta), se = EUR; zwrot i zakup testowy poza sumą; v bez zmian (3)
    const sk = skrot({ zakupy: { cs_live_a: { kiedy: 1, kwota: 9900, waluta: 'pln' }, cs_live_b: { kiedy: 2, kwota: 24900 }, cs_live_c: { kiedy: 3, kwota: 2900, waluta: 'eur' },
      cs_live_d: { kiedy: 4, kwota: 7900, waluta: 'EUR' }, cs_live_e: { kiedy: 5, kwota: 2900, waluta: 'eur', zwrot: 2900 }, cs_test_f: { kiedy: 6, kwota: 9900, waluta: 'eur' } } });
    assert.deepEqual([sk.s, sk.se, sk.z, sk.v], [34800, 10800, 4, 3]);
    assert.ok(!('se' in skrot({ zakupy: { cs_live_a: { kiedy: 1, kwota: 9900 } } })), 'bez zakupów w euro nie ma pola se');
    // Najgorszy przypadek mieści się w limicie metadanych KV (1024 B): wszystkie kursy i wersje, abonament, 10 kodów po 32 znaki, obie waluty
    const kursy = Object.fromEntries(['ebm-101', 'ebm-201', 'ebm-302', 'ai-101', 'ebm-101-en', 'ebm-201-en', 'ebm-302-en', 'ai-101-en'].map(k => [k, { zrodlo: 'stripe' }]));
    const zakupy = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`cs_live_${i}`, { kiedy: 1798000000 + i, kwota: 149900, waluta: i % 2 ? 'eur' : 'pln', rabat: `KOD${String(i).padStart(29, 'X')}` }]));
    const duzy = JSON.stringify(skrot({ kursy, zakupy, wszystkie: { do: 1830000000 }, abonament: { status: 'active', do: 1830000000, produkt: 'abonament:wszystko', kursy: Object.keys(kursy) } }));
    assert.ok(new TextEncoder().encode(duzy).length <= 1024, `metadane ${new TextEncoder().encode(duzy).length} B`);
    zadania = []; await kup(env, { jezyk: 'en' }, bearer(ja.sesja));
    assert.equal(kasa().get('customer'), 'cus_eur');
    stripeOdp['billing_portal/sessions'] = { url: 'https://billing.stripe.com/p/x' };
    for (const [j, kl] of [['en', 'cus_eur'], [undefined, 'cus_pln']]) {
      zadania = []; await zapytanie(env, 'POST', '/api/konto/portal', { wroc: SITE + '/kursy/', ...(j ? { jezyk: j } : {}) }, bearer(ja.sesja));
      assert.equal(new URLSearchParams(zadania.find(x => x.u.endsWith('billing_portal/sessions')).o.body).get('customer'), kl);
    }
    // E-maile w walucie zakupu
    const z = { produkt: 'kurs:test-platny', nazwa: 'Kurs testowy', kwota: 2900, waluta: 'eur', kiedy: teraz(), jezyk: 'en', zgoda14: new Date().toISOString() };
    assert.match(trescPotwierdzenia(env, z).text, /- Price: €29\.00 \(final price/);
    assert.match(trescPotwierdzenia(env, { ...z, kwota: 0, rabat: 'KOD100' }).text, /- Price: €0\.00 \(regular price €29\.00/);
    assert.match(trescPotwierdzenia(env, { ...z, jezyk: undefined }).text, /- cena: 29,00 EUR \(zapłacono\)/);
    assert.match(trescOdstapienia(env, { ...z, odstapiono: teraz() }).text, /We will refund €29\.00/);
    // Odnowienie abonamentu: po angielsku dla zakupu ze strony EN i zawsze w euro
    const inv = { amount_paid: 1200, amount_due: 1200, currency: 'eur', lines: { data: [{ period: { start: Date.UTC(2027, 0, 14) / 1000, end: Date.UTC(2027, 1, 14) / 1000 } }] }, hosted_invoice_url: 'https://invoice.stripe.com/i/x' };
    const fo = trescFaktury(env, 'oplacona', inv, 'All courses'), fn = trescFaktury(env, 'nieudana', inv, 'All courses');
    assert.match(fo.subject, /^Subscription payment received: All courses/); assert.match(fo.text, /€12\.00/); assert.match(fo.text, /Paid period: 14 January 2027 – 14 February 2027/);
    assert.match(fn.subject, /^Subscription payment failed/); assert.match(fn.text, /Pay now: https:\/\/invoice\.stripe\.com/);
    assert.match(trescFaktury(env, 'oplacona', { ...inv, currency: 'pln', amount_paid: 3900 }, 'All courses', 'en').text, /PLN 39\.00/);
    assert.match(trescFaktury(env, 'oplacona', { ...inv, currency: 'pln', amount_paid: 3900 }, 'Wszystkie kursy').text, /^Pobraliśmy opłatę za abonament Wszystkie kursy: 39,00 zł\./);
    // Kody: kwotowe tylko w PLN; procentowe w EUR dopiero 30 dni po starcie EUR (historiaCenEur); minimum 0,50 €
    env = srodowisko({ ADMINI: 'szef@example.com' });
    const adm = await zaloguj(env, 'szef@example.com');
    stripeOdp['coupons'] = () => ({ id: 'kupon_eur' });
    for (const b of [{ kod: 'MINUS10', typ: 'kwota', wartosc: 10 }, { kod: 'PROC20', typ: 'procent', wartosc: 20 }, { kod: 'PROC99', typ: 'procent', wartosc: 99 }])
      assert.equal((await zapytanie(env, 'POST', '/api/admin/rabaty', b, bearer(adm.sesja))).status, 200);
    const zj = async (kod, b) => (await zJson(await zapytanie(env, 'POST', '/api/rabat', { kod, produkt: 'kurs:test-platny', ...b }))).d;
    assert.equal((await zj('MINUS10', { jezyk: 'en' })).blad, 'kod_tylko_pln');
    assert.equal((await zj('MINUS10')).cena, 8900, 'po polsku kod kwotowy działa');
    assert.equal((await zj('PROC20', { jezyk: 'en' })).blad, 'kod_eur_jeszcze_nie', 'bez historii cen w EUR');
    assert.equal((await zJson(await kup(env, { jezyk: 'en', kod: 'PROC20' }))).d.blad, 'kod_eur_jeszcze_nie', 'kasa sprawdza to samo');
    const iso = s => new Date(s * 1000).toISOString().replace(/\.\d+Z$/, '+00:00');
    P.historiaCenEur = { 'kurs:test-platny': [{ od: iso(teraz() - 29 * 86400), cena: 2900 }] };
    assert.equal((await zj('PROC20', { jezyk: 'en' })).blad, 'kod_eur_jeszcze_nie', '29 dni po starcie');
    P.historiaCenEur = { 'kurs:test-platny': [{ od: iso(teraz() - 31 * 86400), cena: 2900 }] };
    const d = await zj('PROC20', { jezyk: 'en' });
    assert.deepEqual([d.cena, d.przed, d.waluta, d.najnizsza && d.najnizsza.cena], [2320, 2900, 'eur', 2900]);
    assert.equal((await zj('PROC99', { jezyk: 'en' })).blad, 'kod_ponizej_minimum', '0,29 € to mniej niż 0,50 €');
    zadania = []; assert.equal((await kup(env, { jezyk: 'en', kod: 'PROC20' })).status, 200);
    assert.equal(kasa().get('discounts[0][coupon]'), 'kupon_eur'); assert.equal(kasa().get('line_items[0][price_data][currency]'), 'eur');
    // Abonament w EUR z kodem: warunki w euro
    P.historiaCenEur['abonament:miesiac'] = [{ od: iso(teraz() - 31 * 86400), cena: 1200 }];
    const a = await zj('PROC20', { jezyk: 'en', produkt: 'abonament:miesiac' });
    assert.match(a.warunki.en, /^€9\.60 for the first month, then €12 per month/);
  } finally { for (const k of Object.keys(P)) delete P[k]; Object.assign(P, kopia); }
});

for (const [nazwa, f] of testy) {
  try { await f(); ok++; console.log('  ✓', nazwa); }
  catch (e) { console.error('  ✗', nazwa, '\n   ', e.message); process.exitCode = 1; }
}
console.log(`worker: ${ok}/${testy.length} testów`);
