// Testy poprawek lekcji z przeglądarki i kursów roboczych (worker/src/edytor.js) w Node, bez sieci: KV to atrapa.
// Użycie: node worker/tests/edytor.js
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';

const W = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FX = path.join(W, 'tests', 'fixture'), TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kursy-ed-'));
for (const f of fs.readdirSync(path.join(W, 'src')).filter(x => x.endsWith('.js') && x !== 'tresc.gen.js')) fs.copyFileSync(path.join(W, 'src', f), path.join(TMP, f));
execFileSync('node', [path.join(W, 'tools', 'tresc.cjs')], { stdio: 'ignore',
  env: { ...process.env, TRESC: FX, PRODUKTY: path.join(FX, 'produkty.json'), PUBLICZNE: path.join(FX, 'publiczne'), TRESC_WYJSCIE: TMP } });
const { default: worker, podpisz } = await import(path.join(TMP, 'index.js'));

function kv() {
  const m = new Map(), meta = new Map();
  return { m, async get(k, typ) { const v = m.get(k); return v == null ? null : typ === 'json' ? JSON.parse(v) : v; },
    async put(k, v, op) { m.set(k, v); if (op && op.metadata) meta.set(k, op.metadata); }, async delete(k) { m.delete(k); meta.delete(k); },
    async list({ prefix = '' } = {}) { return { keys: [...m.keys()].filter(k => k.startsWith(prefix)).sort().map(name => meta.has(name) ? { name, metadata: meta.get(name) } : { name }), list_complete: true }; } };
}
const env = { SITE: 'https://houseofebm.com', SEKRET: 'sekret-testowy', DOSTEP: kv(), ADMINI: 'szef@example.com' };
const sesja = async e => ({ Authorization: 'Bearer ' + await podpisz(env, { t: 'sesja', e, x: Math.floor(Date.now() / 1000) + 3600, v: 0 }) });
const zap = async (metoda, s, h, cialo) => { const r = await worker.fetch(new Request('https://w.test' + s, { method: metoda, headers: { Origin: env.SITE, 'Content-Type': 'application/json', ...h }, body: cialo ? JSON.stringify(cialo) : undefined }), env); return { status: r.status, d: await r.json() }; };
const szef = await sesja('szef@example.com'), ola = await sesja('ola@example.com');

// Uprawnienia: każda trasa tylko dla właściciela
for (const [m, s] of [['GET', '/api/admin/szkice'], ['GET', '/api/admin/szkic/nowy'], ['GET', '/api/admin/poprawki/test-platny'], ['POST', '/api/admin/poprawki/test-platny/01-02']]) {
  assert.equal((await zap(m, s, {}, m === 'POST' ? { zmiany: [] } : null)).status, 401, s);
  assert.equal((await zap(m, s, ola, m === 'POST' ? { zmiany: [] } : null)).d.blad, 'nie_admin', s);
}
assert.equal((await zap('GET', '/api/ja', ola)).d.admin, undefined);
assert.equal((await zap('GET', '/api/ja', szef)).d.admin, true);
assert.equal((await zap('GET', '/api/tresc/test-platny', ola)).status, 403);
assert.equal((await zap('GET', '/api/tresc/test-platny', szef)).status, 200, 'właściciel widzi każdy kurs');

// Propozycje: zapis, odczyt, konflikt, usunięcie
const P = '/api/admin/poprawki/test-platny', z = { nr: 0, przed: '<p>Płatny tekst</p>', po: '<p>Nowy *skróć*</p>' };
let r = await zap('POST', P + '/01-02', szef, { zmiany: [{ ...z, obce: 1 }], wiadomosc: ' film ' });
assert.equal(r.status, 200); assert.deepEqual(r.d.rekord.zmiany, [z]); assert.equal(r.d.rekord.wiadomosc, 'film');
assert.deepEqual((await zap('GET', P, szef)).d.lekcje['01-02'], r.d.rekord);
assert.equal((await zap('POST', P + '/01-02', szef, { zmiany: [z], kiedy: 1 })).status, 409);
assert.equal((await zap('POST', P + '/01-02', szef, { zmiany: [], wiadomosc: '', kiedy: r.d.rekord.kiedy })).d.rekord, null);
assert.deepEqual((await zap('GET', P, szef)).d.lekcje, {});
for (const zle of [[{ nr: 'a', przed: '', po: '' }], [{ nr: 0, po: 'x' }], [null]]) assert.equal((await zap('POST', P + '/01-02', szef, { zmiany: zle })).status, 400);
assert.equal((await zap('GET', '/api/admin/poprawki/nie-ma', szef)).status, 404);
assert.equal((await zap('GET', '/api/admin/poprawki/constructor', szef)).status, 404);
assert.equal((await zap('GET', '/api/admin/poprawki/szkic-nowy', szef)).status, 404);
assert.equal((await zap('GET', '/api/admin/uczestnicy', szef)).status, 200, 'pozostałe trasy panelu działają');

// Kurs roboczy: lista, treść z podpisanym plikiem, propozycje; bez zapisu w kursach dla kursantów
await env.DOSTEP.put('szkic:nowy', JSON.stringify({ slug: 'nowy', title: 'Nowy', lang: 'pl', chapters: [{ title: 'A', lessons: [{ id: '01-01', title: 'L', type: 'text', html: '<p><img src="img/a b.png"></p>', quiz: [{ choices: [{ text: 'x', ok: true }] }] }] }], wideo: { '01-01': { bunny: 'g' } }, pliki: {} }), { metadata: { title: 'Nowy', lessons: 1 } });
await env.DOSTEP.put('plik:szkic-nowy/img/a b.png', 'obraz');
assert.deepEqual((await zap('GET', '/api/admin/szkice', szef)).d.szkice, [{ slug: 'szkic-nowy', title: 'Nowy', lessons: 1 }]);
r = await zap('GET', '/api/admin/szkic/nowy', szef);
assert.equal(r.d.slug, 'szkic-nowy'); assert.equal(r.d.media['01-01'].bunny, 'g'); assert.equal(r.d.chapters[0].lessons[0].quiz[0].choices[0].ok, true);
const adres = /src="([^"]+)"/.exec(r.d.chapters[0].lessons[0].html)[1];
assert.equal((await worker.fetch(new Request(adres), env)).status, 200, 'podpisany obrazek kursu roboczego');
assert.equal((await worker.fetch(new Request(adres.replace(/p=./, 'p=0')), env)).status === 200 && !/p=0/.test(adres), false);
assert.equal((await zap('POST', '/api/admin/poprawki/szkic-nowy/01-01', szef, { zmiany: [], wiadomosc: 'ok' })).status, 200);
assert.equal((await zap('GET', '/api/tresc/szkic-nowy', ola)).status, 404, 'kursu roboczego nie wydaje zwykła trasa');
fs.rmSync(TMP, { recursive: true, force: true });
console.log('edytor: testy przeszły');
