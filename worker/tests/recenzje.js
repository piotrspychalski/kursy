// Testy recenzji kursów (worker/src/recenzje.js) w Node, bez sieci: KV i Resend to atrapy.
// Użycie: node worker/tests/recenzje.js   (generuje tresc.gen.js z tests/fixture do katalogu tymczasowego)
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';

const W = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FX = path.join(W, 'tests', 'fixture'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kursy-rec-'));
for (const f of ['index.js', 'certyfikaty.js', 'admin.js', 'rabaty.js', 'najnizsza.js', 'recenzje.js', 'recenzje-thinkific.js', 'edytor.js']) fs.copyFileSync(path.join(W, 'src', f), path.join(TMP, f));
execFileSync('node', [path.join(W, 'tools', 'tresc.cjs')], { stdio: 'ignore',
  env: { ...process.env, TRESC: FX, PRODUKTY: path.join(FX, 'produkty.json'), PUBLICZNE: path.join(FX, 'publiczne'), TRESC_WYJSCIE: TMP } });
const { default: worker } = await import(path.join(TMP, 'index.js'));

const log = console.log; console.log = (...a) => { if (!/^(link logowania|potwierdzenie zakupu|certyfikat|recenzja)/.test(String(a[0]))) log(...a); };
const testy = [], test = (n, f) => testy.push([n, f]);
const teraz = () => Math.floor(Date.now() / 1000);

function kv() {
  const m = new Map(), meta = new Map();
  const o = { m, zapisy: 0, async get(k, typ) { const v = m.get(k); return v == null ? null : typ === 'json' ? JSON.parse(v) : v; }, async put(k, v, op) { o.zapisy++; m.set(k, v); if (op && op.metadata) meta.set(k, op.metadata); else meta.delete(k); }, async delete(k) { m.delete(k); meta.delete(k); },
    async getWithMetadata(k, typ) { const v = m.get(k); return { value: v == null ? null : typ === 'json' ? JSON.parse(v) : v, metadata: meta.get(k) || null }; },
    async list({ prefix = '' } = {}) { return { keys: [...m.keys()].filter(k => k.startsWith(prefix)).sort().map(name => meta.has(name) ? { name, metadata: meta.get(name) } : { name }), list_complete: true }; } };
  return o;
}
const SITE = 'https://houseofebm.com';
const srodowisko = (extra = {}) => ({ SITE, SEKRET: 'sekret-testowy', DEV: '1', DOSTEP: kv(), RESEND_KEY: 're_test', ...extra });
let maile = [];
globalThis.fetch = async (u, o = {}) => {
  if (String(u) === 'https://api.resend.com/emails') { maile.push(JSON.parse(o.body)); return new Response('{"id":"x"}', { status: 200 }); }
  throw new Error('nieoczekiwany fetch ' + u);
};
// Logowanie i zakup wymagają akceptacji Regulaminu: testy dodają aktualną wersję, chyba że ciało ma własne pole „regulamin”
const zRegulaminem = (sciezka, c) => c && typeof c === 'object' && !('regulamin' in c) && /^\/api\/(zaloguj(\/google)?|kup)$/.test(sciezka) ? { ...c, regulamin: '2026-12-13' } : c;
const zapytanie = (env, metoda, sciezka, cialo, nagl = {}) => (cialo = zRegulaminem(sciezka, cialo), worker.fetch(new Request('https://kursy-dostep.test' + sciezka, {
  method: metoda, headers: { Origin: SITE, 'Content-Type': 'application/json', ...nagl }, body: cialo == null ? undefined : JSON.stringify(cialo) }), env));
const zJson = async r => ({ status: r.status, d: await r.json() });
async function zaloguj(env, email) {
  const { d } = await zJson(await zapytanie(env, 'POST', '/api/zaloguj', { email, wroc: SITE + '/kursy/' }));
  const t = new URL(d.link).searchParams.get('zaloguj');
  const s = (await zJson(await zapytanie(env, 'POST', '/api/zaloguj/link', { t }))).d.sesja;
  return { Authorization: 'Bearer ' + s };
}
// Zakup bez Stripe: wpis jak po przyznaj()
async function kup(env, email, slug) {
  const rek = (await env.DOSTEP.get('u:' + email, 'json')) || {};
  rek.kursy = { ...(rek.kursy || {}), [slug]: { od: teraz(), zrodlo: 'cs_test' } };
  await env.DOSTEP.put('u:' + email, JSON.stringify(rek));
}
// Zegar testów: przesunięcie, żeby poprawka miała inny czas zmiany niż wersja zatwierdzona
let przesuniecie = 0;
const zegarNode = Date.now;
Date.now = () => zegarNode() + przesuniecie * 1000;
const czekaj = s => { przesuniecie += s; };
const R = '/api/recenzje/test-platny', A = '/api/admin/recenzje';
const dobra = { ocena: 5, tekst: 'Bardzo praktyczny kurs.\nPolecam.', podpis: 'Anna K.' };

test('lista publiczna bez sesji: pusta, bez „moja”; nieznany kurs → 404', async () => {
  const env = srodowisko();
  const { status, d } = await zJson(await zapytanie(env, 'GET', R));
  assert.equal(status, 200);
  assert.deepEqual(d, { lista: [], srednia: null, ile: 0 });
  assert.equal((await zapytanie(env, 'GET', '/api/recenzje/nie-ma-takiego')).status, 404);
  assert.equal((await zapytanie(env, 'GET', '/api/recenzje/..%2Fx')).status, 404);
});

test('recenzja tylko z sesją i dostępem do kursu', async () => {
  const env = srodowisko(), email = 'ola@example.com';
  assert.equal((await zapytanie(env, 'POST', R, dobra)).status, 401);
  const h = await zaloguj(env, email);
  assert.equal((await zJson(await zapytanie(env, 'POST', R, dobra, h))).d.blad, 'brak_dostepu');
  const g = (await zJson(await zapytanie(env, 'GET', R, null, h))).d;
  assert.equal(g.mozna, false); assert.equal(g.moja, null);
  await kup(env, email, 'test-platny');
  const { status, d } = await zJson(await zapytanie(env, 'POST', R, dobra, h));
  assert.equal(status, 200); assert.equal(d.moja.stan, 'oczekuje');
  // Kurs bezpłatny dla zalogowanych: każdy zalogowany może ocenić
  assert.equal((await zapytanie(env, 'POST', '/api/recenzje/test-logowanie', dobra, h)).status, 200);
});

test('walidacja: ocena 1–5 całkowita, podpis 2–40 znaków bez e-maila i linku, tekst do 1500 znaków', async () => {
  const env = srodowisko(), email = 'val@example.com', h = await zaloguj(env, email);
  await kup(env, email, 'test-platny');
  const blad = async b => (await zJson(await zapytanie(env, 'POST', R, b, h))).d.blad;
  for (const o of [0, 6, 3.5, '4x', null]) assert.equal(await blad({ ...dobra, ocena: o }), 'zla_ocena', String(o));
  for (const p of ['', 'A', 'x'.repeat(41), 'ja@example.com', 'https://spam.pl']) assert.equal(await blad({ ...dobra, podpis: p }), 'zly_podpis', p);
  assert.equal(await blad({ ...dobra, tekst: 'x'.repeat(1501) }), 'za_dlugi_tekst');
  // Sama ocena bez komentarza jest w porządku; znaki sterujące znikają
  const { d } = await zJson(await zapytanie(env, 'POST', R, { ocena: '4', tekst: 'ok\u0000‮!', podpis: '  Jan   K. ' }, h));
  assert.equal(d.moja.ocena, 4); assert.equal(d.moja.tekst, 'ok!'); assert.equal(d.moja.podpis, 'Jan K.');
});

test('moderacja: oczekująca niewidoczna; zatwierdzona publiczna (bez e-maila), średnia; e-mail do właściciela', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' }), adm = await zaloguj(env, 'szef@example.com');
  maile = [];
  const osoby = [['a@example.com', 5], ['b@example.com', 4], ['c@example.com', 1]];
  for (const [e, o] of osoby) { const h = await zaloguj(env, e); await kup(env, e, 'test-platny'); await zapytanie(env, 'POST', R, { ...dobra, ocena: o, podpis: 'Osoba ' + o }, h); }
  maile = maile.filter(m => /^Recenzja/.test(m.subject));
  assert.equal(maile.length, 3);
  assert.deepEqual(maile[0].to, ['info@houseofebm.com']); assert.match(maile[0].subject, /test-platny/); assert.match(maile[0].text, /a@example\.com/);
  assert.equal((await zJson(await zapytanie(env, 'GET', R))).d.ile, 0);
  // Panel: tylko admin
  assert.equal((await zapytanie(env, 'GET', A, null, await zaloguj(env, 'a@example.com'))).status, 403);
  assert.equal((await zapytanie(env, 'GET', A)).status, 401);
  const lista = (await zJson(await zapytanie(env, 'GET', A, null, adm))).d;
  assert.equal(lista.oczekuje, 3); assert.equal(lista.recenzje.length, 3);
  const r = e => lista.recenzje.find(x => x.email === e);
  for (const e of ['a@example.com', 'b@example.com']) {
    const { d } = await zJson(await zapytanie(env, 'POST', A, { kurs: 'test-platny', email: e, akcja: 'zatwierdz', zmieniono: r(e).zmieniono }, adm));
    assert.equal(d.recenzja.stan, 'opublikowana');
  }
  assert.equal((await zJson(await zapytanie(env, 'POST', A, { kurs: 'test-platny', email: 'c@example.com', akcja: 'odrzuc' }, adm))).d.recenzja.stan, 'odrzucona');
  const pub = (await zJson(await zapytanie(env, 'GET', R))).d;
  assert.equal(pub.ile, 2); assert.equal(pub.srednia, 4.5);
  assert.deepEqual((await zJson(await zapytanie(env, 'GET', '/api/recenzje'))).d, { oceny: { 'test-platny': { srednia: 4.5, ile: 2 } } });
  assert.ok(!JSON.stringify(pub).includes('@'), 'lista publiczna bez e-maili');
  assert.deepEqual(Object.keys(pub.lista[0]).sort(), ['kiedy', 'ocena', 'podpis', 'tekst']);
  // Kursant widzi stan swojej (odrzuconej) recenzji
  assert.equal((await zJson(await zapytanie(env, 'GET', R, null, await zaloguj(env, 'c@example.com')))).d.moja.stan, 'odrzucona');
  assert.equal((await zapytanie(env, 'POST', A, { kurs: 'test-platny', email: 'a@example.com', akcja: 'cos' }, adm)).status, 400);
  assert.equal((await zapytanie(env, 'POST', A, { kurs: 'test-platny', email: 'nikt@example.com', akcja: 'zatwierdz' }, adm)).status, 404);
});

test('poprawka opublikowanej znika z listy do ponownego zatwierdzenia; zatwierdzenie starej wersji → 409', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' }), adm = await zaloguj(env, 'szef@example.com');
  const e = 'p@example.com', h = await zaloguj(env, e); await kup(env, e, 'test-platny');
  const z1 = (await zJson(await zapytanie(env, 'POST', R, dobra, h))).d.moja.zmieniono;
  await zapytanie(env, 'POST', A, { kurs: 'test-platny', email: e, akcja: 'zatwierdz', zmieniono: z1 }, adm);
  assert.equal((await zJson(await zapytanie(env, 'GET', R))).d.ile, 1);
  maile = [];
  // Ta sama treść: bez zmian i bez ponownej moderacji
  assert.equal((await zJson(await zapytanie(env, 'POST', R, dobra, h))).d.moja.stan, 'opublikowana');
  assert.equal(maile.filter(m => /^Recenzja/.test(m.subject)).length, 0);
  czekaj(5);
  const z2 = (await zJson(await zapytanie(env, 'POST', R, { ...dobra, ocena: 2 }, h))).d.moja.zmieniono;
  assert.equal((await zJson(await zapytanie(env, 'GET', R))).d.ile, 0);
  maile = maile.filter(m => /^Recenzja/.test(m.subject));
  assert.equal(maile.length, 1); assert.match(maile[0].text, /Poprawiona/);
  assert.equal((await zJson(await zapytanie(env, 'POST', A, { kurs: 'test-platny', email: e, akcja: 'zatwierdz', zmieniono: z1 }, adm))).d.blad, 'recenzja_zmieniona');
  await zapytanie(env, 'POST', A, { kurs: 'test-platny', email: e, akcja: 'zatwierdz', zmieniono: z2 }, adm);
  const pub = (await zJson(await zapytanie(env, 'GET', R))).d;
  assert.equal(pub.ile, 1); assert.equal(pub.srednia, 2);
});

test('kursant usuwa swoją recenzję; admin usuwa cudzą; usunięcie konta usuwa recenzje', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' }), adm = await zaloguj(env, 'szef@example.com');
  const pub = async () => (await zJson(await zapytanie(env, 'GET', R))).d.ile;
  const dodaj = async e => { const h = await zaloguj(env, e); await kup(env, e, 'test-platny'); await zapytanie(env, 'POST', R, dobra, h);
    await zapytanie(env, 'POST', A, { kurs: 'test-platny', email: e, akcja: 'zatwierdz' }, adm); return h; };
  const h1 = await dodaj('u1@example.com'); await dodaj('u2@example.com'); const h3 = await dodaj('u3@example.com');
  assert.equal(await pub(), 3);
  await zapytanie(env, 'POST', R + '/usun', null, h1);
  assert.equal(await pub(), 2);
  await zapytanie(env, 'POST', A, { kurs: 'test-platny', email: 'u2@example.com', akcja: 'usun' }, adm);
  assert.equal(await pub(), 1);
  assert.equal((await zapytanie(env, 'POST', '/api/konto/usun', { potwierdz: true }, h3)).status, 200);
  assert.equal(await pub(), 0);
  assert.equal(env.DOSTEP.m.get('rec:test-platny:u3@example.com'), undefined);
  assert.deepEqual((await zJson(await zapytanie(env, 'GET', '/api/recenzje'))).d, { oceny: {} });
});

test('import z Thinkific: tylko admin, jednorazowo, opublikowane ze źródłem, bez daty; usunięta nie wraca', async () => {
  const { THINKIFIC } = await import(path.join(TMP, 'recenzje-thinkific.js'));
  // W testach kursy z fixture: podmieniamy dane importu na kurs testowy
  THINKIFIC['test-platny'] = [{ ocena: 5, tytul: 'Polecam', tekst: 'Świetny kurs.', podpis: 'Magda K.' }, { ocena: 4, tytul: '', tekst: '', podpis: 'Jan N.' }];
  const env = srodowisko({ ADMINI: 'szef@example.com' }), adm = await zaloguj(env, 'szef@example.com');
  // Kursy z danych, których nie ma w fixture (ebm-001, ebm-001-en…), czekają; do importu jest tylko kurs testowy
  assert.deepEqual((await zJson(await zapytanie(env, 'GET', A, null, adm))).d.thinkific, ['test-platny']);
  assert.equal((await zapytanie(env, 'POST', A + '/import', {}, await zaloguj(env, 'x@example.com'))).status, 403);
  assert.equal((await zJson(await zapytanie(env, 'POST', A + '/import', {}, adm))).d.dodane, 2);
  const pub = (await zJson(await zapytanie(env, 'GET', R))).d;
  assert.equal(pub.ile, 2); assert.equal(pub.srednia, 4.5);
  assert.deepEqual(pub.lista[0], { ocena: 5, tekst: 'Świetny kurs.', podpis: 'Magda K.', kiedy: null, tytul: 'Polecam', zrodlo: 'thinkific' });
  assert.deepEqual((await zJson(await zapytanie(env, 'GET', A, null, adm))).d.thinkific, []);
  await zapytanie(env, 'POST', A, { kurs: 'test-platny', email: 'thinkific-2', akcja: 'usun' }, adm);
  assert.equal((await zJson(await zapytanie(env, 'POST', A + '/import', {}, adm))).d.dodane, 0);
  assert.equal((await zJson(await zapytanie(env, 'GET', R))).d.ile, 1);
  // Nowa recenzja kursanta jest przed przeniesionymi
  const h = await zaloguj(env, 'nowy@example.com'); await kup(env, 'nowy@example.com', 'test-platny');
  await zapytanie(env, 'POST', R, dobra, h);
  await zapytanie(env, 'POST', A, { kurs: 'test-platny', email: 'nowy@example.com', akcja: 'zatwierdz' }, adm);
  assert.equal((await zJson(await zapytanie(env, 'GET', R))).d.lista[0].podpis, 'Anna K.');
});

test('KV z opóźnieniem: decyzja od razu na liście, choć list() i get() pokazują jeszcze stary stan; recsum zapisany raz', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' }), adm = await zaloguj(env, 'szef@example.com'), e = 'kv@example.com';
  const h = await zaloguj(env, e), L = '/api/recenzje/test-logowanie'; await kup(env, e, 'test-platny');
  for (const u of [R, L]) await zapytanie(env, 'POST', u, dobra, h);
  // Odczyty recenzji zamrożone na stanie sprzed decyzji, jak w KV tuż po zapisie
  const { list, get, put } = env.DOSTEP, zapisy = [];
  const zamroz = async () => {
    const klucze = await list.call(env.DOSTEP, { prefix: 'rec:' }), stare = {};
    for (const k of klucze.keys) stare[k.name] = JSON.stringify(await get.call(env.DOSTEP, k.name, 'json'));
    env.DOSTEP.list = async ({ prefix }) => ({ ...klucze, keys: klucze.keys.filter(k => k.name.startsWith(prefix)) });
    env.DOSTEP.get = async function (k, typ) { return k in stare ? JSON.parse(stare[k]) : get.call(this, k, typ); };
  };
  const odmroz = () => Object.assign(env.DOSTEP, { list, get });
  for (const [u, kurs] of [[R, 'test-platny'], [L, 'test-logowanie']]) {
    await zamroz();
    const { d } = await zJson(await zapytanie(env, 'POST', A, { kurs, email: e, akcja: 'zatwierdz' }, adm));
    assert.equal(d.ile, 1); assert.equal(d.srednia, 5);
    assert.equal((await zJson(await zapytanie(env, 'GET', u))).d.ile, 1);
    odmroz();
  }
  env.DOSTEP.put = function (k, ...x) { zapisy.push(k); return put.call(this, k, ...x); };
  await zamroz();
  assert.equal((await zapytanie(env, 'POST', '/api/konto/usun', { potwierdz: true }, h)).status, 200);
  odmroz();
  assert.equal(zapisy.filter(k => k === 'recsum').length, 1, 'recsum: jeden zapis przy dwóch kursach');
  assert.deepEqual((await zJson(await zapytanie(env, 'GET', '/api/recenzje'))).d, { oceny: {} });
});

test('dwie decyzje tuż po sobie przy spóźnionym list(): obie recenzje na liście, zdjęta znika', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' }), adm = await zaloguj(env, 'szef@example.com'), osoby = ['d1@example.com', 'd2@example.com'];
  for (const e of osoby) { const h = await zaloguj(env, e); await kup(env, e, 'test-platny'); await zapytanie(env, 'POST', R, dobra, h); }
  const stare = await env.DOSTEP.list({ prefix: 'rec:' });
  for (const k of stare.keys) k.metadata = { s: 'oczekuje' }; // stare rekordy mają metadane ze stanem: nie wolno na nich polegać
  env.DOSTEP.list = async ({ prefix }) => ({ ...stare, keys: stare.keys.filter(k => k.name.startsWith(prefix)) });
  const decyzja = async (email, akcja) => (await zJson(await zapytanie(env, 'POST', A, { kurs: 'test-platny', email, akcja }, adm))).d.ile;
  assert.equal(await decyzja(osoby[0], 'zatwierdz'), 1);
  assert.equal(await decyzja(osoby[1], 'zatwierdz'), 2);
  assert.equal(await decyzja(osoby[0], 'odrzuc'), 1);
  assert.equal(await decyzja(osoby[1], 'usun'), 0);
});

let ok = 0;
for (const [n, f] of testy) {
  try { await f(); ok++; log('  ✓ ' + n); } catch (e) { log('  ✗ ' + n + '\n    ' + (e.stack || e.message).split('\n').slice(0, 3).join('\n    ')); }
}
fs.rmSync(TMP, { recursive: true, force: true });
log(`recenzje: ${ok}/${testy.length} testów`);
if (ok !== testy.length) process.exit(1);
