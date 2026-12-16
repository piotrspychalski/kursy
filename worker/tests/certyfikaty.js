// Testy zapisu postępu i certyfikatów (worker/src/certyfikaty.js) w Node, bez sieci: KV i Resend to atrapy.
// Użycie: node worker/tests/certyfikaty.js   (generuje tresc.gen.js z tests/fixture do katalogu tymczasowego)
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';

const W = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FX = path.join(W, 'tests', 'fixture'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kursy-cert-'));
for (const f of ['index.js', 'certyfikaty.js', 'admin.js', 'rabaty.js', 'najnizsza.js', 'recenzje.js', 'recenzje-thinkific.js']) fs.copyFileSync(path.join(W, 'src', f), path.join(TMP, f));
execFileSync('node', [path.join(W, 'tools', 'tresc.cjs')], { stdio: 'ignore',
  env: { ...process.env, TRESC: FX, PRODUKTY: path.join(FX, 'produkty.json'), PUBLICZNE: path.join(FX, 'publiczne'), TRESC_WYJSCIE: TMP } });
const { default: worker } = await import(path.join(TMP, 'index.js'));
const { ocenPytania, numer, okImie, stanKursu, PROG, czasWLekcji } = await import(path.join(TMP, 'certyfikaty.js'));
const { PROGRAM } = await import(path.join(TMP, 'tresc.gen.js'));

const log = console.log; console.log = (...a) => { if (!/^(link logowania|potwierdzenie zakupu|certyfikat)/.test(String(a[0]))) log(...a); };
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
const P = '/api/postep/test-platny', D = '/api/postep/test-darmowy';
const DOBRZE_P = { '01-03': [[0]] }, DOBRZE_D = { '01-02': [[0], [1, 0], [1]] };
// Zegar testów stoi i rusza tylko przez czekaj(): czas w lekcji liczy serwer z Date.now(), więc na obciążonym komputerze
// prawdziwa sekunda mijała między zapytaniami i „brakuje” bywało o 1 mniejsze
let przesuniecie = 0;
const start = Date.now();
Date.now = () => start + przesuniecie * 1000;
const czekaj = s => { przesuniecie += s; };
// Przejście lekcji jak w odtwarzaczu: wejście (start), czas w lekcji, ukończenie; potem quizy przez /api/quiz
async function przejdz(env, h, kurs, ids, quizy = {}) {
  for (const id of ids) {
    await zapytanie(env, 'POST', `/api/postep/${kurs}`, { start: id }, h);
    czekaj(600);
    await zapytanie(env, 'POST', `/api/postep/${kurs}`, { ukonczone: [id] }, h);
  }
  for (const [id, odp] of Object.entries(quizy)) await zapytanie(env, 'POST', `/api/quiz/${kurs}/${id}`, { odp }, h);
}

test('program: lekcje i klucze quizów, także kursów publicznych i „po zalogowaniu”', () => {
  assert.deepEqual(PROGRAM['test-platny'].lekcje, ['01-01', '01-02', '01-03', '02-01']);
  assert.deepEqual(PROGRAM['test-platny'].quizy, { '01-03': [[0]] });
  assert.deepEqual(PROGRAM['test-darmowy'].quizy['01-02'], [[0], [0, 1], [1]]);
  assert.equal(PROGRAM['test-darmowy'].wideoMin, 2);
  // Minimalny czas: film z Bunny — 40% długości; bez filmu i tekstu — 0,8 × 5 s; quiz — brak
  assert.deepEqual(PROGRAM['test-platny'].min, { '01-01': 24, '01-02': 4, '02-01': 36 });
  assert.deepEqual(PROGRAM['test-darmowy'].min, { '01-01': 4 });
  assert.ok(PROGRAM['test-logowanie']);
});

test('ocena quizu: dokładnie poprawne odpowiedzi, kolejność bez znaczenia, zły format odrzucony', () => {
  const k = [[0], [0, 1], [1]];
  assert.deepEqual(ocenPytania(k, [[0], [1, 0], [1]]), [true, true, true]);
  assert.deepEqual(ocenPytania(k, [[0], [0], [1]]), [true, false, true]); // wielokrotny wybór: brak jednej poprawnej = błąd
  assert.deepEqual(ocenPytania(k, [[0, 1], [0, 1], []]), [false, true, false]);
  assert.deepEqual(ocenPytania(k, [[0], [0, 1]]), null);
  assert.deepEqual(ocenPytania(k, 3), null);
  assert.deepEqual(ocenPytania(k, [[0], ['0'], [1]]), null);
  assert.equal(PROG, 0.7);
});

test('numer certyfikatu i imię', () => {
  const nr = numer('ebm-302', Date.UTC(2026, 11, 13) / 1000, new Uint8Array([0, 1, 2, 3, 4, 30]));
  assert.equal(nr, 'HOEBM-302-26-23456Z');
  assert.match(numer('ebm-001'), /^HOEBM-001-\d{2}-[2-9A-HJKMNP-Z]{6}$/);
  assert.equal(okImie('  Jan   Kowalski '), 'Jan Kowalski');
  assert.equal(okImie('Anna Nowak-Wiśniewska'), 'Anna Nowak-Wiśniewska');
  assert.equal(okImie("dr hab. Zoë O'Neil"), "dr hab. Zoë O'Neil");
  for (const z of ['Jan', '', 'Jan <b>Kowalski</b>', 'x'.repeat(50) + ' ' + 'y'.repeat(40), 'Jan 123']) assert.equal(okImie(z), null, z);
});

test('postęp: bez logowania 401, kurs płatny bez zakupu 403, nieznany kurs 404', async () => {
  const env = srodowisko();
  assert.equal((await zapytanie(env, 'GET', P)).status, 401);
  const h = await zaloguj(env, 'a@example.com');
  assert.equal((await zJson(await zapytanie(env, 'GET', P, null, h))).d.blad, 'brak_dostepu');
  assert.equal((await zapytanie(env, 'GET', '/api/postep/nie-ma', null, h)).status, 404);
  const { status, d } = await zJson(await zapytanie(env, 'GET', D, null, h));
  assert.equal(status, 200);
  assert.deepEqual([d.done, d.ukonczony, d.uprawniony, d.certyfikat, d.lekcji], [[], false, false, null, 2]);
});

test('postęp: dopisuje tylko lekcje z programu, nie cofa, nie zapisuje KV bez zmiany', async () => {
  const env = srodowisko(), h = await zaloguj(env, 'b@example.com');
  await kup(env, 'b@example.com', 'test-platny');
  await przejdz(env, h, 'test-platny', ['01-01', '02-01']);
  let { d } = await zJson(await zapytanie(env, 'POST', P, { ukonczone: ['01-01', 'obca', '02-01'] }, h));
  assert.deepEqual(d.done.sort(), ['01-01', '02-01']);
  const zapisy = env.DOSTEP.zapisy;
  ({ d } = await zJson(await zapytanie(env, 'POST', P, { ukonczone: ['01-01'] }, h)));
  assert.equal(env.DOSTEP.zapisy, zapisy, 'powtórka bez zapisu do KV');
  ({ d } = await zJson(await zapytanie(env, 'POST', P, { ukonczone: [] }, h)));
  assert.deepEqual(d.done.sort(), ['01-01', '02-01'], 'pusty zapis nic nie cofa');
  assert.equal(d.ukonczonych, 2);
});

test('ukończenie lekcji potwierdza serwer: bez wejścia albo za wcześnie nie liczy się, czas sumuje się z wejść', async () => {
  const env = srodowisko(), h = await zaloguj(env, 'czas@example.com');
  await kup(env, 'czas@example.com', 'test-platny');
  // Bez wejścia do lekcji: odrzucone, z brakującym czasem
  let { d } = await zJson(await zapytanie(env, 'POST', P, { ukonczone: ['02-01', '01-02'] }, h));
  assert.deepEqual([d.done, d.zaMalo], [[], { '02-01': 36, '01-02': 4 }]);
  // Wejście, 20 s, „ukończona” — za wcześnie (film 90 s → 36 s)
  ({ d } = await zJson(await zapytanie(env, 'POST', P, { start: '02-01' }, h)));
  assert.deepEqual(d.lekcja, { id: '02-01', ukonczona: false, brakuje: 36 });
  czekaj(20);
  ({ d } = await zJson(await zapytanie(env, 'POST', P, { ukonczone: ['02-01'] }, h)));
  assert.deepEqual([d.done, d.zaMalo['02-01']], [[], 16]);
  // Przejście do innej lekcji zamyka czas w 02-01; czekanie w innej lekcji go nie dolicza
  await zapytanie(env, 'POST', P, { start: '01-02' }, h);
  czekaj(3600);
  ({ d } = await zJson(await zapytanie(env, 'POST', P, { ukonczone: ['02-01', '01-02'] }, h)));
  assert.deepEqual([d.done, d.zaMalo], [['01-02'], { '02-01': 16 }]);
  // Powrót do 02-01: dolicza się do wcześniejszych 20 s
  ({ d } = await zJson(await zapytanie(env, 'POST', P, { start: '02-01' }, h)));
  assert.equal(d.lekcja.brakuje, 16);
  czekaj(16);
  ({ d } = await zJson(await zapytanie(env, 'POST', P, { ukonczone: ['02-01'] }, h)));
  assert.deepEqual(d.done.sort(), ['01-02', '02-01']);
  // Jedno wejście liczy się najwyżej 4 h
  await zapytanie(env, 'POST', P, { start: '01-01' }, h);
  czekaj(10 * 3600);
  const p = JSON.parse(env.DOSTEP.m.get('p:czas@example.com:test-platny'));
  assert.equal(czasWLekcji(p, '01-01', teraz()), 4 * 3600);
});

test('quiz na koncie: 3 próby do zaliczenia, potem blokada; próby po zaliczeniu się nie liczą; /api/postep nie przyjmuje wyników', async () => {
  const env = srodowisko(), h = await zaloguj(env, 'c@example.com'), Q = '/api/quiz/test-darmowy/01-02';
  let { d } = await zJson(await zapytanie(env, 'GET', Q, null, h));
  assert.deepEqual([d.proby, d.limit, d.zostalo, d.zaliczony, d.zablokowany, d.z], [0, 3, 3, false, false, 3]);
  // Stare pole „quizy” w /api/postep jest pomijane
  ({ d } = await zJson(await zapytanie(env, 'POST', D, { quizy: DOBRZE_D }, h)));
  assert.deepEqual([d.quiz, d.quizyDoZaliczenia], [{}, ['01-02']]);
  assert.equal((await zJson(await zapytanie(env, 'POST', Q, { odp: 3 }, h))).d.blad, 'zle_odpowiedzi', 'zły format nie zużywa próby');
  ({ d } = await zJson(await zapytanie(env, 'POST', Q, { odp: [[0], [0], [1]] }, h)));
  assert.deepEqual([d.dobrze, d.wyniki, d.zaliczony, d.proby, d.zostalo], [2, [true, false, true], false, 1, 2], '2/3 = 67% < 70%');
  assert.ok(!('poprawne' in d) && !('why' in d));
  ({ d } = await zJson(await zapytanie(env, 'POST', Q, { odp: [[1], [0], [1]] }, h)));
  assert.deepEqual([d.proby, d.zostalo, d.najlepszy], [2, 1, 2], 'gorsza próba nie obniża wyniku');
  ({ d } = await zJson(await zapytanie(env, 'POST', Q, { odp: [[1], [0], [0]] }, h)));
  assert.deepEqual([d.proby, d.zostalo, d.zablokowany], [3, 0, true]);
  let r = await zJson(await zapytanie(env, 'POST', Q, { odp: DOBRZE_D['01-02'] }, h));
  assert.deepEqual([r.status, r.d.blad], [403, 'limit_prob'], 'czwarta próba odrzucona, nawet z dobrymi odpowiedziami');
  ({ d } = await zJson(await zapytanie(env, 'GET', D, null, h)));
  assert.deepEqual([d.quiz['01-02'], d.zablokowane, d.limitProb], [2, ['01-02'], 3]);
  // Inny quiz: zaliczony w pierwszej próbie, kolejne próby nie zużywają limitu, klucz po zaliczeniu
  const h2 = await zaloguj(env, 'c2@example.com');
  ({ d } = await zJson(await zapytanie(env, 'POST', Q, { odp: DOBRZE_D['01-02'] }, h2)));
  assert.deepEqual([d.dobrze, d.zaliczony, d.proby, d.zostalo, d.poprawne], [3, true, 1, null, [[0], [0, 1], [1]]]);
  for (let i = 0; i < 4; i++) ({ d } = await zJson(await zapytanie(env, 'POST', Q, { odp: [[1], [0], [0]] }, h2)));
  assert.deepEqual([d.zaliczony, d.zaliczonyKiedys, d.proby, d.najlepszy, !!d.poprawne], [false, true, 1, 3, true]);
  assert.deepEqual(stanKursu(PROGRAM['test-darmowy'], { done: {}, quiz: {} }).quizyDoZaliczenia, ['01-02']);
});

test('admin odblokowuje quiz: zeruje próby, wpis w historii; tylko admin, tylko zablokowany', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' }), email = 'blok@example.com', h = await zaloguj(env, email);
  const szef = await zaloguj(env, 'szef@example.com'), Q = '/api/quiz/test-darmowy/01-02', zle = { odp: [[1], [0], [0]] };
  const A = (cialo, kto = szef) => zapytanie(env, 'POST', '/api/admin/proby', cialo, kto);
  assert.equal((await zJson(await A({ email, kurs: 'test-darmowy', quiz: '01-02' }))).d.blad, 'brak_prob');
  for (let i = 0; i < 3; i++) await zapytanie(env, 'POST', Q, zle, h);
  assert.equal((await zapytanie(env, 'POST', Q, zle, h)).status, 403);
  let { d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnik?email=' + email, null, szef));
  assert.deepEqual([d.postep['test-darmowy'].zablokowane, d.postep['test-darmowy'].proby], [['01-02'], { '01-02': 3 }]);
  assert.equal((await A({ email, kurs: 'test-darmowy', quiz: '01-02' }, h)).status, 403, 'kursant nie odblokuje sam');
  assert.equal((await zJson(await A({ email, kurs: 'test-darmowy', quiz: '01-01' }))).d.blad, 'zly_quiz');
  assert.equal((await A({ email, kurs: 'test-darmowy', quiz: '01-02' })).status, 200);
  ({ d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnik?email=' + email, null, szef)));
  assert.deepEqual([d.postep['test-darmowy'].zablokowane, d.zmiany.map(r => [r.akcja, r.kto, r.kurs, r.quiz, r.bylo])], [[], [['odblokuj_quiz', 'szef@example.com', 'test-darmowy', '01-02', 3]]]);
  assert.deepEqual(d.postep['test-darmowy'].odblokowania, { '01-02': 1 });
  assert.ok(!env.DOSTEP.m.has('u:' + email) || !JSON.stringify(JSON.parse(env.DOSTEP.m.get('u:' + email))).includes('odblokuj'), 'u:<email> (zakupy) nietknięte');
  ({ d } = await zJson(await zapytanie(env, 'GET', Q, null, h)));
  assert.deepEqual([d.proby, d.zostalo, d.najlepszy], [0, 3, 0], 'nowe 3 próby, najlepszy wynik zostaje');
  ({ d } = await zJson(await zapytanie(env, 'POST', Q, { odp: DOBRZE_D['01-02'] }, h)));
  assert.equal(d.zaliczony, true);
});

test('panel: postęp na liście kont (metadane i starszy zapis bez nich tak samo) i lekcje w szczegółach', async () => {
  const env = srodowisko({ ADMINI: 'szef@example.com' }), email = 'post@example.com', h = await zaloguj(env, email), szef = await zaloguj(env, 'szef@example.com');
  const naLiscie = async () => (await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnicy', null, szef))).d.uczestnicy.find(x => x.email === email);
  assert.deepEqual((await naLiscie()).postepy, []);
  await zapytanie(env, 'POST', '/api/quiz/test-darmowy/01-02', { odp: DOBRZE_D['01-02'] }, h);
  const u = await naLiscie(), p = u.postepy[0], prog = PROGRAM['test-darmowy'];
  assert.deepEqual([u.postepy.length, p.kurs, p.ukonczonych, p.lekcji, p.zaliczonych, p.quizow], [1, 'test-darmowy', 1, prog.lekcje.length, 1, Object.keys(prog.quizy).length]);
  assert.ok(p.ostatnio > 0);
  // zapis sprzed metadanych: panel czyta rekord i pokazuje to samo
  const klucz = `p:${email}:test-darmowy`;
  await env.DOSTEP.put(klucz, env.DOSTEP.m.get(klucz));
  assert.deepEqual((await naLiscie()).postepy, u.postepy);
  const { d } = await zJson(await zapytanie(env, 'GET', '/api/admin/uczestnik?email=' + email, null, szef)), l = d.postep['test-darmowy'].lista;
  assert.deepEqual(l.map(x => x.id), prog.lekcje);
  const q = l.find(x => x.id === '01-02');
  assert.ok(q.kiedy > 0 && q.tytul && q.tytul !== '01-02');
  assert.deepEqual(q.quiz, { z: 3, dobrze: 3, proby: 1 });
  assert.equal(l.find(x => x.id !== '01-02').kiedy, null);
});

test('/api/tresc bez kluczy quizów i wyjaśnień: przeglądarka dostaje same pytania i odpowiedzi do wyboru', async () => {
  const env = srodowisko(), h = await zaloguj(env, 'k@example.com');
  await kup(env, 'k@example.com', 'test-platny');
  const r = await zapytanie(env, 'GET', '/api/tresc/test-platny', null, h), tekst = await r.text();
  assert.equal(r.status, 200);
  const q = JSON.parse(tekst).lekcje['01-03'].quiz;
  assert.deepEqual(q, [{ prompt: '<p>2+2?</p>', choices: [{ text: '4' }, { text: '5' }] }]);
  assert.doesNotMatch(tekst, /"ok"|"why"|Bo 2 \+ 2/);
});

test('POST /api/quiz: serwer ocenia odpowiedzi, klucz i wyjaśnienia dopiero po zaliczeniu, zapis najlepszego wyniku', async () => {
  const env = srodowisko(), Q = '/api/quiz/test-platny/01-03';
  assert.equal((await zapytanie(env, 'POST', Q, { odp: [[0]] })).status, 401, 'kurs płatny bez logowania');
  const h = await zaloguj(env, 'q@example.com');
  assert.equal((await zJson(await zapytanie(env, 'POST', Q, { odp: [[0]] }, h))).d.blad, 'brak_dostepu');
  await kup(env, 'q@example.com', 'test-platny');
  assert.equal((await zapytanie(env, 'POST', '/api/quiz/test-platny/01-01', { odp: [] }, h)).status, 404, 'lekcja bez quizu');
  assert.equal((await zJson(await zapytanie(env, 'POST', Q, { odp: [1] }, h))).d.blad, 'zle_odpowiedzi');
  let { d } = await zJson(await zapytanie(env, 'POST', Q, { odp: [[1]] }, h));
  assert.deepEqual([d.dobrze, d.z, d.wyniki, d.zaliczony, d.zapisano], [0, 1, [false], false, true]);
  assert.ok(!('poprawne' in d) && !('why' in d), 'niezaliczony: bez klucza i wyjaśnień');
  ({ d } = await zJson(await zapytanie(env, 'POST', Q, { odp: [[0]] }, h)));
  assert.deepEqual([d.dobrze, d.zaliczony, d.poprawne, d.why], [1, true, [[0]], ['<p>Bo 2 + 2 = 4.</p>']]);
  ({ d } = await zJson(await zapytanie(env, 'POST', Q, { odp: [[1]] }, h)));
  assert.equal(d.najlepszy, 1, 'gorsza próba nie obniża wyniku');
  // Starsza strona dosyła odpowiedzi przez /api/postep: bez 400, pomijane, wynik na koncie się nie zmienia
  let r = await zJson(await zapytanie(env, 'POST', P, { quizy: { '01-03': [[1]] } }, h));
  assert.deepEqual([r.status, r.d.quiz['01-03']], [200, 1]);
  ({ d } = await zJson(await zapytanie(env, 'GET', P, null, h)));
  assert.equal(d.quiz['01-03'], 1);
  assert.ok(d.done.includes('01-03') && !d.quizyDoZaliczenia.length);
  // Kurs otwarty bez logowania: sam wynik ogólny — bez wskazania pytań, kluczy i wyjaśnień, nawet po zaliczeniu; bez zapisu
  ({ d } = await zJson(await zapytanie(env, 'POST', '/api/quiz/test-darmowy/01-02', { odp: DOBRZE_D['01-02'] })));
  assert.deepEqual(Object.keys(d).sort(), ['dobrze', 'id', 'kurs', 'prog', 'z', 'zaliczony', 'zapisano']);
  assert.deepEqual([d.dobrze, d.zaliczony, d.zapisano], [3, true, false]);
  assert.equal((await zapytanie(env, 'GET', '/api/quiz/test-darmowy/01-02')).status, 401, 'stan prób tylko na koncie');
  // Limit zapytań bez logowania na IP (60/h)
  const ip = { 'CF-Connecting-IP': '203.0.113.7' };
  for (let i = 0; i < 60; i++) assert.equal((await zapytanie(env, 'POST', '/api/quiz/test-darmowy/01-02', { odp: DOBRZE_D['01-02'] }, ip)).status, 200);
  assert.equal((await zapytanie(env, 'POST', '/api/quiz/test-darmowy/01-02', { odp: DOBRZE_D['01-02'] }, ip)).status, 429);
  ({ d } = await zJson(await zapytanie(env, 'POST', '/api/quiz/test-darmowy/01-02', { odp: [[0], [0], [1]] }, h)));
  assert.deepEqual([d.dobrze, d.wyniki, d.zapisano], [2, [true, false, true], true]);
  assert.equal((await zJson(await zapytanie(env, 'GET', D, null, h))).d.quiz['01-02'], 2);
});

test('certyfikat kursu płatnego: tylko po ukończeniu, imię raz, publiczna weryfikacja bez e-maila, e-mail z linkiem', async () => {
  const env = srodowisko(), email = 'd@example.com', h = await zaloguj(env, email);
  await kup(env, email, 'test-platny');
  const C = '/api/certyfikat/test-platny';
  assert.equal((await zJson(await zapytanie(env, 'POST', C, { imie: 'Jan Kowalski' }, h))).d.blad, 'kurs_nieukonczony');
  await przejdz(env, h, 'test-platny', ['01-01', '01-02', '02-01'], DOBRZE_P);
  assert.equal((await zJson(await zapytanie(env, 'GET', P, null, h))).d.ukonczony, true);
  assert.equal((await zJson(await zapytanie(env, 'POST', C, { imie: 'Jan' }, h))).d.blad, 'zle_imie');
  maile = [];
  const { status, d } = await zJson(await zapytanie(env, 'POST', C, { imie: ' Jan  Kowalski ' }, h));
  assert.equal(status, 200);
  assert.match(d.nr, /^HOEBM-TESTPLAT-\d{2}-[2-9A-HJKMNP-Z]{6}$/);
  assert.equal(d.adres, `https://houseofebm.com/certyfikat/?nr=${d.nr}`);
  assert.equal(maile.length, 1);
  assert.ok(maile[0].to[0] === email && maile[0].text.includes(d.adres) && maile[0].text.includes('Jan Kowalski'));
  // Drugi raz: ten sam numer, imienia nie da się zmienić, bez drugiego e-maila
  const d2 = (await zJson(await zapytanie(env, 'POST', C, { imie: 'Anna Nowak' }, h))).d;
  assert.equal(d2.nr, d.nr);
  assert.equal(maile.length, 1);
  const w = await zJson(await zapytanie(env, 'GET', '/api/certyfikat/' + d.nr));
  assert.equal(w.status, 200);
  assert.deepEqual([w.d.imie, w.d.kurs, w.d.tytul, w.d.wazny, w.d.wideoMin], ['Jan Kowalski', 'test-platny', 'Kurs testowy', true, 3]);
  assert.ok(!JSON.stringify(w.d).includes('example.com'), 'weryfikacja nie ujawnia e-maila');
  const st = (await zJson(await zapytanie(env, 'GET', P, null, h))).d;
  assert.deepEqual([st.certyfikat, st.imie], [d.nr, 'Jan Kowalski']);
  // Unieważniony
  const c = JSON.parse(env.DOSTEP.m.get('cert:' + d.nr)); c.wazny = false; env.DOSTEP.m.set('cert:' + d.nr, JSON.stringify(c));
  assert.deepEqual((await zJson(await zapytanie(env, 'GET', '/api/certyfikat/' + d.nr))).d, { nr: d.nr, wazny: false, lang: 'pl' }, 'bez imienia i nazwiska');
});

test('wersje językowe: kurs bazowy i język w programie (płatne z „wersje”, otwarte po przyrostku -en)', () => {
  assert.deepEqual([PROGRAM['test-platny-en'].baza, PROGRAM['test-platny-en'].lang], ['test-platny', 'en']);
  assert.deepEqual([PROGRAM['test-darmowy-en'].baza, PROGRAM['test-darmowy-en'].lang], ['test-darmowy', 'en']);
  assert.deepEqual([PROGRAM['test-platny'].baza, PROGRAM['test-platny'].lang], [undefined, 'pl']);
});

test('jeden certyfikat na kurs: wersja ukończona jako pierwsza (EN) wydaje go po angielsku, wersja PL pokazuje ten sam', async () => {
  const env = srodowisko(), email = 'wersje@example.com', h = await zaloguj(env, email);
  await kup(env, email, 'test-platny');
  const PE = '/api/postep/test-platny-en', CE = '/api/certyfikat/test-platny-en', C = '/api/certyfikat/test-platny';
  await przejdz(env, h, 'test-platny-en', ['01-01', '01-02']);
  assert.equal((await zJson(await zapytanie(env, 'GET', PE, null, h))).d.ukonczony, true);
  maile = [];
  const { status, d } = await zJson(await zapytanie(env, 'POST', CE, { imie: 'Jan Kowalski' }, h));
  assert.equal(status, 200);
  assert.match(d.nr, /^HOEBM-TESTPLAT-/);
  assert.equal(maile.length, 1);
  assert.ok(maile[0].subject === 'Certificate of completion: Test course' && maile[0].text.includes('Congratulations') && maile[0].text.includes(d.adres));
  const w = (await zJson(await zapytanie(env, 'GET', '/api/certyfikat/' + d.nr))).d;
  assert.deepEqual([w.kurs, w.tytul, w.lang], ['test-platny-en', 'Test course', 'en']);
  // Wersja PL: postęp osobny (nieukończona), ale certyfikat ten sam; drugi wniosek nie wystawia nowego
  const st = (await zJson(await zapytanie(env, 'GET', P, null, h))).d;
  assert.deepEqual([st.ukonczony, st.certyfikat], [false, d.nr]);
  assert.equal((await zJson(await zapytanie(env, 'POST', C, { imie: 'Jan Kowalski' }, h))).d.nr, d.nr);
  await przejdz(env, h, 'test-platny', ['01-01', '01-02', '02-01'], DOBRZE_P);
  assert.equal((await zJson(await zapytanie(env, 'POST', C, { imie: 'Jan Kowalski' }, h))).d.nr, d.nr);
  assert.equal(maile.length, 1);
  assert.deepEqual(JSON.parse(env.DOSTEP.m.get('u:' + email)).certyfikaty, { 'test-platny': d.nr });
  assert.equal([...env.DOSTEP.m.keys()].filter(k => k.startsWith('cert:')).length, 1);
});

test('certyfikat PL: po polsku (lang pl), wersja EN pokazuje ten sam numer', async () => {
  const env = srodowisko(), email = 'pl-pierwszy@example.com', h = await zaloguj(env, email);
  await kup(env, email, 'test-platny');
  await przejdz(env, h, 'test-platny', ['01-01', '01-02', '02-01'], DOBRZE_P);
  maile = [];
  const d = (await zJson(await zapytanie(env, 'POST', '/api/certyfikat/test-platny', { imie: 'Jan Kowalski' }, h))).d;
  assert.ok(maile[0].subject.startsWith('Certyfikat ukończenia: '));
  assert.equal((await zJson(await zapytanie(env, 'GET', '/api/certyfikat/' + d.nr))).d.lang, 'pl');
  assert.equal((await zJson(await zapytanie(env, 'GET', '/api/postep/test-platny-en', null, h))).d.certyfikat, d.nr);
});

test('weryfikacja: nieznany numer 404, numer w złym formacie nie jest kursem', async () => {
  const env = srodowisko();
  assert.equal((await zJson(await zapytanie(env, 'GET', '/api/certyfikat/HOEBM-302-26-ABCDEF'))).d.blad, 'brak_certyfikatu');
  assert.equal((await zapytanie(env, 'GET', '/api/certyfikat/cokolwiek')).status, 404);
});

test('adresy z nazwami z Object.prototype: 404, nie błąd serwera', async () => {
  const env = srodowisko(), h = await zaloguj(env, 'proto@example.com');
  for (const [m, a, b] of [['GET', '/api/quiz/constructor/x'], ['POST', '/api/quiz/constructor/x', { odp: [] }], ['GET', '/api/quiz/test-darmowy/constructor'],
    ['POST', '/api/quiz/test-darmowy/constructor', { odp: [[0]] }], ['GET', '/api/postep/constructor'], ['POST', '/api/certyfikat/constructor', { imie: 'Jan Kowalski' }]])
    assert.equal((await zapytanie(env, m, a, b, h)).status, 404, `${m} ${a}`);
  assert.equal((await zapytanie(env, 'GET', '/api/quiz/constructor/x')).status, 404);
});

test('certyfikat kursu bezpłatnego: tylko z płatnym dostępem (zakup albo pakiet), ważny po wygaśnięciu pakietu', async () => {
  const env = srodowisko(), email = 'e@example.com', h = await zaloguj(env, email);
  const C = '/api/certyfikat/test-darmowy';
  await przejdz(env, h, 'test-darmowy', ['01-01'], DOBRZE_D);
  let r = await zJson(await zapytanie(env, 'POST', C, { imie: 'Ewa Zielińska' }, h));
  assert.deepEqual([r.status, r.d.blad], [403, 'certyfikat_platny']);
  // Pakiet 12 miesięcy
  const rek = JSON.parse(env.DOSTEP.m.get('u:' + email) || '{}');
  rek.wszystkie = { od: teraz(), do: teraz() + 86400, zrodlo: 'cs_test' };
  env.DOSTEP.m.set('u:' + email, JSON.stringify(rek));
  assert.equal((await zJson(await zapytanie(env, 'GET', D, null, h))).d.uprawniony, true);
  r = await zJson(await zapytanie(env, 'POST', C, { imie: 'Ewa Zielińska' }, h));
  assert.equal(r.status, 200);
  // Pakiet wygasł: certyfikat dalej ważny i widoczny
  const rek2 = JSON.parse(env.DOSTEP.m.get('u:' + email)); rek2.wszystkie.do = teraz() - 10; env.DOSTEP.m.set('u:' + email, JSON.stringify(rek2));
  assert.equal((await zJson(await zapytanie(env, 'GET', '/api/certyfikat/' + r.d.nr))).d.wazny, true);
  assert.equal((await zJson(await zapytanie(env, 'POST', C, {}, h))).d.nr, r.d.nr);
});

test('usunięcie konta: postęp znika, certyfikat zostaje', async () => {
  const env = srodowisko(), email = 'f@example.com', h = await zaloguj(env, email);
  await kup(env, email, 'test-platny');
  await przejdz(env, h, 'test-platny', ['01-01', '01-02', '02-01'], DOBRZE_P);
  await przejdz(env, h, 'test-darmowy', ['01-01']);
  const { d } = await zJson(await zapytanie(env, 'POST', '/api/certyfikat/test-platny', { imie: 'Filip Nowak' }, h));
  // Trasa usunięcia konta (index.js) woła usunDaneKursanta: postęp znika, certyfikat zostaje
  assert.equal((await zapytanie(env, 'POST', '/api/konto/usun', { potwierdz: true }, h)).status, 200);
  assert.ok(!env.DOSTEP.m.has('u:' + email), 'konto usunięte');
  assert.ok(![...env.DOSTEP.m.keys()].some(k => k.startsWith(`p:${email}:`)), 'postęp usunięty');
  assert.equal((await zJson(await zapytanie(env, 'GET', '/api/certyfikat/' + d.nr))).d.wazny, true);
});

test('certyfikat usunięty ręcznie z KV (sprzeciw): konto go nie pokazuje, można wystawić nowy', async () => {
  const env = srodowisko(), email = 'g@example.com', h = await zaloguj(env, email);
  await kup(env, email, 'test-platny');
  await przejdz(env, h, 'test-platny', ['01-01', '01-02', '02-01'], DOBRZE_P);
  const { d } = await zJson(await zapytanie(env, 'POST', '/api/certyfikat/test-platny', { imie: 'Gosia Nowak' }, h));
  env.DOSTEP.m.delete('cert:' + d.nr);
  assert.equal((await zJson(await zapytanie(env, 'GET', P, null, h))).d.certyfikat, null);
  const n = (await zJson(await zapytanie(env, 'POST', '/api/certyfikat/test-platny', { imie: 'Małgorzata Nowak' }, h))).d.nr;
  assert.ok(n && n !== d.nr);
});

let ok = 0;
for (const [n, f] of testy) {
  try { await f(); ok++; log('  ✓ ' + n); } catch (e) { log('  ✗ ' + n + '\n    ' + (e.stack || e.message).split('\n').slice(0, 3).join('\n    ')); }
}
fs.rmSync(TMP, { recursive: true, force: true });
log(`certyfikaty: ${ok}/${testy.length} testów`);
if (ok !== testy.length) process.exit(1);
