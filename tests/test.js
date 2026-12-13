// Testy treści i budowy: node tests/test.js (bez zależności). Budują stronę w katalogu tymczasowym; dist/ zostaje bez zmian.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const R = path.join(__dirname, '..');
let bledy = 0;
const ok = (warunek, opis) => { if (!warunek) { bledy++; console.error('✗ ' + opis); } };

// 1. Treść kursów
for (const slug of fs.readdirSync(path.join(R, 'content')).filter(d => fs.existsSync(path.join(R, 'content', d, 'course.json')))) {
  const c = JSON.parse(fs.readFileSync(path.join(R, 'content', slug, 'course.json'), 'utf8'));
  ok(c.title && c.summary, `${slug}: tytuł i opis kursu`);
  const lekcje = c.chapters.flatMap(ch => ch.lessons);
  const ids = lekcje.map(l => l.id);
  ok(new Set(ids).size === ids.length, `${slug}: powtórzone id lekcji`);
  for (const l of lekcje) {
    ok(['video', 'text', 'quiz'].includes(l.type), `${slug} ${l.id}: nieznany typ ${l.type}`);
    ok(l.type !== 'text' || (l.html && l.html.length > 50), `${slug} ${l.id}: lekcja tekstowa bez treści`);
    ok(l.type !== 'quiz' || (l.quiz && l.quiz.length), `${slug} ${l.id}: quiz bez pytań`);
    for (const [qi, q] of (l.quiz || []).entries()) {
      ok(q.choices.length >= 2, `${slug} ${l.id} pyt. ${qi + 1}: mniej niż 2 odpowiedzi`);
      ok(q.choices.some(x => x.ok), `${slug} ${l.id} pyt. ${qi + 1}: brak poprawnej odpowiedzi`);
      ok(q.multi || q.choices.filter(x => x.ok).length === 1, `${slug} ${l.id} pyt. ${qi + 1}: jednokrotny wybór z kilkoma poprawnymi`);
    }
    const h = JSON.stringify(l);
    ok(!/thinkific|wistia|courses\.houseofebm\.com|fr-view|style=/i.test(h), `${slug} ${l.id}: pozostałości po Thinkific (adresy, klasy, style)`);
    ok(!/<(script|iframe|object|embed|form)\b/i.test(h), `${slug} ${l.id}: niedozwolony znacznik`);
    for (const m of (l.html || '').matchAll(/src="img\/([^"]+)"/g)) ok(fs.existsSync(path.join(R, 'content', slug, 'img', m[1])), `${slug} ${l.id}: brak obrazka ${m[1]}`);
  }
}

// 2. Budowa
// Budowa do katalogu tymczasowego (bez OneDrive), żeby nie ruszać dist/ z lokalnym wideo podglądu
const D = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kursy-test-'));
process.on('exit', () => fs.rmSync(D, { recursive: true, force: true }));
execFileSync('node', ['build.js'], { cwd: R, stdio: 'pipe', env: { ...process.env, ONEDRIVE: '/nie-ma', DIST: D } });
const html = fs.readFileSync(path.join(D, 'kursy', 'index.html'), 'utf8');
ok(!/%[A-Z]+%|\/\*APP\*\//.test(html), 'dist/kursy/index.html: niepodmienione znaczniki');
for (const f of ['index.html', 'courses/index.html', '404.html']) {
  const h = fs.existsSync(path.join(D, f)) ? fs.readFileSync(path.join(D, f), 'utf8') : '';
  ok(h.startsWith('<!DOCTYPE html>') && !/%[A-Z_]+%/.test(h), `dist/${f}: brak strony albo niepodmienione znaczniki`);
}
ok(/href="kursy\/#\/ebm-001"/.test(fs.readFileSync(path.join(D, 'index.html'), 'utf8')), 'strona domowa: link do EBM 001');
const js = html.split('<script>')[1].split('</script>')[0];
try { new Function(js); } catch (e) { ok(false, 'dist/kursy/index.html: błąd składni JS ' + e.message); }
ok(!fs.existsSync(path.join(D, 'kursy', 'media')), 'dist/kursy/media nie może trafić do publikacji (bez OneDrive)');
const KATALOG = JSON.parse(html.match(/const KATALOG = (.*);\n/)[1]);
for (const k of KATALOG.kursy) {
  const plik = path.join(D, 'kursy', 'k', k.slug + '.js');
  ok(fs.existsSync(plik), `dist/kursy/k/${k.slug}.js`);
  const s = fs.readFileSync(plik, 'utf8');
  ok(/^KURSY\.dodaj\(\{.*\}\);\n$/s.test(s), `dist/kursy/k/${k.slug}.js: format`);
  const dane = JSON.parse(s.slice('KURSY.dodaj('.length, -3));
  for (const [id, m] of Object.entries(dane.media)) ok(!m.file, `${k.slug} ${id}: lokalny plik wideo w publikacji`);
}

// 3. Logika postępu i tras w przeglądarce bez przeglądarki (minimalny DOM)
const ls = {};
global.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); } };
global.document = { querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } } };
global.window = { addEventListener() {}, scrollTo() {} };
global.location = { hash: '' };
const kod = fs.readdirSync(path.join(R, 'src/app')).filter(f => f.endsWith('.js') && f !== '10-start.js').sort()
  .map(f => fs.readFileSync(path.join(R, 'src/app', f), 'utf8')).join('\n');
const api = new Function('KATALOG', kod + '\nreturn { Postep, czas, lekcjiSlownie, KURSY };')(KATALOG);
ok(api.czas(89) === '1:29' && api.czas(3416) === '56:56', 'czas() formatowanie');
ok(api.czas(6147) === '1:42:27', 'czas() z godzinami');
ok(api.lekcjiSlownie(1) === '1 lekcja' && api.lekcjiSlownie(3) === '3 lekcje' && api.lekcjiSlownie(29) === '29 lekcji' && api.lekcjiSlownie(12) === '12 lekcji' && api.lekcjiSlownie(22) === '22 lekcje', 'odmiana „lekcja”');
api.Postep.ukoncz('x', '01-01'); api.Postep.ukoncz('x', '01-01'); api.Postep.quiz('x', '08-01', 4); api.Postep.quiz('x', '08-01', 2);
const p = api.Postep.wczytaj('x');
ok(p.done.length === 1 && p.quiz['08-01'] === 4, 'postęp: bez duplikatów, najlepszy wynik quizu');
ls['hoebm-kursy:y'] = '{zepsute';
ok(Array.isArray(api.Postep.wczytaj('y').done), 'postęp: uszkodzony zapis nie psuje strony');

if (bledy) { console.error(`\n${bledy} błędów`); process.exit(1); }
console.log('✓ wszystkie testy przeszły');
