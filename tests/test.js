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
    for (const f of l.files || []) {
      ok(f.name && f.file && !/[\\/]|^\./.test(f.file), `${slug} ${l.id}: załącznik bez nazwy albo ze ścieżką (${f.file})`);
      ok(f.file && fs.existsSync(path.join(R, 'content', slug, 'pliki', f.file)), `${slug} ${l.id}: brak załącznika ${f.file}`);
    }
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
{ // Widok angielski nie prowadzi do polskiej listy kursów ani o niej nie wspomina
  const c = fs.readFileSync(path.join(D, 'courses/index.html'), 'utf8'), d = fs.readFileSync(path.join(D, 'index.html'), 'utf8');
  ok(/<html lang="en">/.test(c) && /<base href="\.\.\/kursy\/">/.test(c) && /<link rel="canonical" href="https:\/\/houseofebm\.com\/courses\/">/.test(c), 'courses: język, <base> albo adres kanoniczny');
  ok(!/<!--\/?META-->/.test(c + html), 'znaczniki META zostały na stronie');
  const lista = (c.match(/<main id="app">([\s\S]*?)<\/main>/) || [])[1] || '';
  ok(/#\/ebm-001-en/.test(lista) && !/#\/(?![\w-]+-en")/.test(lista), 'courses: na liście mają być tylko kursy angielskie');
  ok(!/Courses in Polish|available in Polish/.test(d), 'strona domowa: polskie kursy w wersji angielskiej');
}
ok(/href="kursy\/#\/ebm-001"/.test(fs.readFileSync(path.join(D, 'index.html'), 'utf8')), 'strona domowa: link do EBM 001');
const js = html.split('<script>')[1].split('</script>')[0];
try { new Function(js); } catch (e) { ok(false, 'dist/kursy/index.html: błąd składni JS ' + e.message); }
ok(!fs.existsSync(path.join(D, 'kursy', 'media')), 'dist/kursy/media nie może trafić do publikacji (bez OneDrive)');
const KATALOG = JSON.parse(html.match(/const KATALOG = (.*);\n/)[1]);
{ // CSP: każdy skrypt wpisany w stronę ma swój skrót, bez 'unsafe-inline' dla skryptów
  const c = (html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/) || [])[1] || '';
  const sc = (c.match(/script-src ([^;]+)/) || [])[1] || '';
  ok(c && !sc.includes('unsafe-inline'), 'CSP: brak meta albo script-src z unsafe-inline');
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g))
    ok(sc.includes(`'sha256-${require('crypto').createHash('sha256').update(m[1], 'utf8').digest('base64')}'`), 'CSP: skrypt w stronie bez skrótu');
  ok(/frame-src[^;]*iframe\.mediadelivery\.net/.test(c), 'CSP: brak Bunny w frame-src');
}
ok(!KATALOG.zapowiedzi.some(z => KATALOG.kursy.some(k => k.slug === z.slug)), '„Wkrótce”: kurs, który jest już w katalogu');
{ // Martwa zapowiedź w site.json; nazwa bez terminu, bo pokazuje ją też angielska strona zapowiedzi
  const z = JSON.parse(fs.readFileSync(path.join(R, 'content/site.json'), 'utf8')).zapowiedzi;
  ok(!z.some(x => KATALOG.kursy.some(k => k.slug === x.slug)), 'site.json: zapowiedź kursu, który już jest');
  ok(KATALOG.zapowiedzi.every(x => !/\d{4}|%/.test(x.title) && (!x.termin || (x.termin.pl && x.termin.en))), 'zapowiedź: termin w tytule albo bez wersji PL/EN');
}
for (const k of KATALOG.kursy) {
  const plik = path.join(D, 'kursy', 'k', k.slug + '.js');
  ok(fs.existsSync(plik), `dist/kursy/k/${k.slug}.js`);
  const s = fs.readFileSync(plik, 'utf8');
  ok(/^KURSY\.dodaj\(\{.*\}\);\n$/s.test(s), `dist/kursy/k/${k.slug}.js: format`);
  const dane = JSON.parse(s.slice('KURSY.dodaj('.length, -3));
  for (const [id, m] of Object.entries(dane.media)) ok(!m.file, `${k.slug} ${id}: lokalny plik wideo w publikacji`);
  // Klucze quizów zostają w Workerze (POST /api/quiz): na stronie pytania bez „ok” i „why”, także w kursach otwartych
  for (const l of dane.chapters.flatMap(ch => ch.lessons)) for (const q of l.quiz || [])
    ok(!('why' in q) && q.choices.every(x => !('ok' in x)), `${k.slug} ${l.id}: klucz albo wyjaśnienie quizu na stronie`);
}

// 2b. Kurs płatny z prywatnego repo (przykładowe kursy-tresc i produkty.json): na stronę sam program i podgląd,
//     pełną treść wydaje worker. Przykładowy kurs to kopia EBM 001 pod inną nazwą.
{
  const P = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kursy-platne-'));
  process.on('exit', () => fs.rmSync(P, { recursive: true, force: true }));
  fs.cpSync(path.join(R, 'content/ebm-001'), path.join(P, 'tresc/content/test-platny'), { recursive: true });
  const c = JSON.parse(fs.readFileSync(path.join(R, 'content/ebm-001/course.json'), 'utf8'));
  const lekcje = c.chapters.flatMap(ch => ch.lessons), wolna = lekcje[0].id;
  const produkty = { platne: ['test-platny'], podglad: { 'test-platny': [wolna] },
    produkty: { 'test-platny': { nazwa: 'Test', cena: 9900, waluta: 'pln', stripePrice: 'price_test', sekret: 'x' } } };
  const buduj = (prod, nazwa) => {
    fs.writeFileSync(path.join(P, nazwa + '.json'), JSON.stringify(prod));
    execFileSync('node', ['build.js'], { cwd: R, stdio: 'pipe', env: { ...process.env, ONEDRIVE: '/nie-ma', TRESC: path.join(P, 'tresc'),
      DIST: path.join(P, nazwa), PRODUKTY: path.join(P, nazwa + '.json') } });
  };
  // Budowa ma się zatrzymać z czytelnym komunikatem „build: …”, a nie z przypadkowym wyjątkiem
  const pada = (prod, nazwa) => { try { buduj(prod, nazwa); return false; } catch (e) { return /^build: /m.test(String(e.stderr)); } };
  buduj(produkty, 'ok');
  const s = fs.readFileSync(path.join(P, 'ok/kursy/k/test-platny.js'), 'utf8'), dane = JSON.parse(s.slice('KURSY.dodaj('.length, -3));
  const pl = dane.chapters.flatMap(ch => ch.lessons);
  ok(pl.length === lekcje.length && pl.every(l => l.title), 'płatny: program kursu w całości');
  ok(pl.filter(l => l.id !== wolna).every(l => l.platna && !l.html && !l.quiz && !l.files), 'płatny: lekcje spoza podglądu bez treści');
  ok(!pl.find(l => l.id === wolna).platna, 'płatny: lekcja z podglądu dostępna');
  ok(Object.keys(dane.media).every(id => id === wolna || id.startsWith(wolna + '-')), 'płatny: wideo tylko dla podglądu');
  const uzyte = new Set([...(pl.find(l => l.id === wolna).html || '').matchAll(/src="img\/[^/"]+\/([^"]+)"/g)].map(m => m[1]));
  const img = path.join(P, 'ok/kursy/img/test-platny');
  ok((fs.existsSync(img) ? fs.readdirSync(img) : []).every(f => uzyte.has(f)), 'płatny: na stronie tylko obrazki lekcji z podglądu');
  const K = JSON.parse(fs.readFileSync(path.join(P, 'ok/kursy/index.html'), 'utf8').match(/const KATALOG = (.*);\n/)[1]);
  ok(K.produkty['test-platny'].cena === 9900, 'płatny: cena w katalogu');
  ok(!JSON.stringify(K).includes('price_test') && !JSON.stringify(K).includes('sekret'), 'płatny: do katalogu tylko nazwa, cena i waluta');
  ok(K.kursy.find(k => k.slug === 'test-platny').dostep === 'platny', 'płatny: dostep = platny');
  // Ten sam kurs jako darmowy po zalogowaniu: treść dalej tylko u workera, bez ceny
  buduj({ logowanie: ['test-platny'], podglad: { 'test-platny': [wolna] } }, 'login');
  const KL = JSON.parse(fs.readFileSync(path.join(P, 'login/kursy/index.html'), 'utf8').match(/const KATALOG = (.*);\n/)[1]);
  const kl = KL.kursy.find(k => k.slug === 'test-platny'), sl = fs.readFileSync(path.join(P, 'login/kursy/k/test-platny.js'), 'utf8');
  const dl = JSON.parse(sl.slice('KURSY.dodaj('.length, -3)).chapters.flatMap(ch => ch.lessons);
  ok(kl.dostep === 'logowanie', 'logowanie: dostep = logowanie');
  ok(dl.filter(l => l.id !== wolna).every(l => l.platna && !l.html && !l.quiz), 'logowanie: lekcje spoza podglądu bez treści');
  ok(pada({ platne: ['test-platny'], logowanie: ['test-platny'] }, 'oba'), 'kurs naraz płatny i za logowaniem zatrzymuje budowę');
  // Bezpieczniki: kurs z prywatnego repo bez opłaty, płatny kurs z publicznego repo, literówka
  ok(pada({}, 'bez-oplaty'), 'płatny: kurs z kursy-tresc spoza „platne” zatrzymuje budowę');
  ok(pada({ ...produkty, platne: ['test-platny', 'ebm-001'] }, 'publiczny-platny'), 'płatny: płatny kurs z publicznego content/ zatrzymuje budowę');
  ok(pada({ ...produkty, platne: ['test-platny', 'ebm-01'] }, 'literowka'), 'płatny: literówka w nazwie kursu zatrzymuje budowę');
}

// 2a. Załączniki e-maila zakupu: PDF-y z worker/wrangler.toml muszą być w src/publiczne/umowa/ (nowa wersja Regulaminu = najpierw tools/pdf_umowy.sh)
{
  const toml = fs.readFileSync(path.join(R, 'worker', 'wrangler.toml'), 'utf8'), wersja = (toml.match(/^REGULAMIN_WERSJA = "([^"]+)"/m) || [])[1];
  for (const [, klucz, plik] of toml.matchAll(/^(\w+_PDF) = "https:\/\/houseofebm\.com\/umowa\/([^"]+)"/gm))
    ok(fs.existsSync(path.join(R, 'src', 'publiczne', 'umowa', plik)), `wrangler.toml ${klucz}: brak pliku src/publiczne/umowa/${plik} (uruchom sh tools/pdf_umowy.sh ${wersja})`);
  for (const k of ['REGULAMIN_PDF', 'TERMS_PDF']) ok(new RegExp(`^${k} = "[^"]*-${wersja}\\.pdf"`, 'm').test(toml), `wrangler.toml ${k}: nazwa pliku ma mieć wersję ${wersja} (REGULAMIN_WERSJA)`);
}

// 3. Logika postępu i tras w przeglądarce bez przeglądarki (minimalny DOM)
const ls = {};
global.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); } };
global.document = { querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } } };
global.window = { addEventListener() {}, scrollTo() {} };
global.location = { hash: '' };
const kod = fs.readFileSync(path.join(R, 'src/jezyk.js'), 'utf8') + fs.readdirSync(path.join(R, 'src/app')).filter(f => f.endsWith('.js') && f !== '10-start.js').sort()
  .map(f => fs.readFileSync(path.join(R, 'src/app', f), 'utf8')).join('\n');
const api = new Function('KATALOG', kod + '\nreturn { Postep, czas, lekcjiSlownie, KURSY, pozycjeKatalogu };')(KATALOG);
ok(api.czas(89) === '1:29' && api.czas(3416) === '56:56', 'czas() formatowanie');
ok(api.czas(6147) === '1:42:27', 'czas() z godzinami');
ok(api.lekcjiSlownie(1) === '1 lekcja' && api.lekcjiSlownie(3) === '3 lekcje' && api.lekcjiSlownie(29) === '29 lekcji' && api.lekcjiSlownie(12) === '12 lekcji' && api.lekcjiSlownie(22) === '22 lekcje', 'odmiana „lekcja”');
api.Postep.ukoncz('x', '01-01'); api.Postep.ukoncz('x', '01-01'); api.Postep.quiz('x', '08-01', 4); api.Postep.quiz('x', '08-01', 2);
const p = api.Postep.wczytaj('x');
ok(p.done.length === 1 && p.quiz['08-01'] === 4, 'postęp: bez duplikatów, najlepszy wynik quizu');
ls['hoebm-kursy:y'] = '{zepsute';
ok(Array.isArray(api.Postep.wczytaj('y').done), 'postęp: uszkodzony zapis nie psuje strony');

{ // Język przeglądarki (src/jezyk.js): polskie adresy z przeglądarki w innym języku otwierają wersję angielską
  const start = fs.readFileSync(path.join(R, 'src/app/10-start.js'), 'utf8');
  const wejdz = ({ jezyki = ['it-IT'], hash = '', search = '', zapis = {}, ua = 'Mozilla/5.0', skad = '', lista = 'pl' }) => {
    let cel = null;
    const loc = { hash, search, host: 'houseofebm.com', pathname: '/kursy/', replace: u => { cel = u; } };
    const doc = { ...document, referrer: skad, documentElement: { lang: lista } };
    const hist = { replaceState: (a, b, u) => { cel = u; } };
    new Function('KATALOG', 'location', 'document', 'navigator', 'localStorage', 'history', `${kod}\nstartPoAngielsku();`)(
      KATALOG, loc, doc, { languages: jezyki, language: jezyki[0], userAgent: ua }, { getItem: k => zapis[k] ?? null, setItem() {} }, hist);
    return cel;
  };
  ok(/if \(!startPoAngielsku\(\)\) trasa\(\);/.test(start), 'język: start odtwarzacza sprawdza język przeglądarki');
  ok(wejdz({}) === '../courses/' && wejdz({ jezyki: ['en-US', 'pl'] }) === '../courses/', 'język: lista kursów → /courses/');
  ok(wejdz({ search: '?utm_source=ig' }) === '../courses/?utm_source=ig', 'język: parametry kampanii przechodzą dalej');
  ok(wejdz({ jezyki: ['pl-PL', 'en'] }) === null && wejdz({ jezyki: ['pl'], hash: '#/ebm-001' }) === null, 'język: polska przeglądarka zostaje');
  ok(wejdz({ zapis: { 'hoebm-lang': 'pl' } }) === null && wejdz({ jezyki: ['pl'], zapis: { 'hoebm-lang': 'en' } }) === '../courses/', 'język: wybór z paska ma pierwszeństwo');
  ok(wejdz({ search: '?lang=pl' }) === null && wejdz({ search: '?zaloguj=x' }) === null && wejdz({ search: '?kupiono=x', hash: '#/ebm-001' }) === null, 'język: ?lang=, logowanie i powrót z kasy bez przekierowania');
  ok(wejdz({ skad: 'https://houseofebm.com/terms/' }) === null, 'język: link z tej samej strony');
  ok(wejdz({ ua: 'Mozilla/5.0 (compatible; Googlebot/2.1)' }) === null, 'język: robot wyszukiwarki widzi polską stronę');
  ok(wejdz({ hash: '#/ebm-001' }) === '/kursy/#/ebm-001-en' && wejdz({ hash: '#/ebm-001-en' }) === null, 'język: kurs → wersja angielska');
  ok(wejdz({ hash: '#/ebm-001', zapis: { 'hoebm-kursy:konto': '{}' } }) === null && wejdz({ hash: '#/ebm-001', zapis: { 'hoebm-kursy:ebm-001': '{"done":["01-01"]}' } }) === null, 'język: rozpoczęty kurs i zalogowany bez zmiany');
  ok(wejdz({ lista: 'en' }) === null, 'język: /courses/ bez zmian');
  for (const [z, na] of [['regulamin', 'terms'], ['prywatnosc', 'privacy']])
    ok(fs.readFileSync(path.join(D, z, 'index.html'), 'utf8').includes(`location.replace('../${na}/'`) && fs.existsSync(path.join(D, na, 'index.html')), `język: ${z} → ${na}`);
}
{ // Katalog: bez filtra każdy kurs dokładnie raz (wersja EN przy polskim), po wybraniu języka tylko ten język
  const slugi = f => api.pozycjeKatalogu({ grupa: '', jezyk: '', ...f }).flatMap(g => g.pozycje).flatMap(x => [x.kurs, x.druga]).filter(Boolean).map(k => k.slug).sort().join();
  const oczekiwane = war => KATALOG.kursy.filter(war).map(k => k.slug).sort().join();
  ok(slugi({}) === oczekiwane(() => true), 'katalog: kurs zgubiony albo powtórzony');
  for (const j of ['pl', 'en']) ok(slugi({ jezyk: j }) === oczekiwane(k => k.lang === j), `katalog: filtr języka ${j}`);
  ok(slugi({ grupa: 'ai' }) === oczekiwane(k => /^ai-/.test(k.slug)), 'katalog: filtr AI');
  ok(api.pozycjeKatalogu({ grupa: 'ebm', jezyk: '' })[0].pozycje.some(x => x.kurs.slug === 'ebm-001' && x.druga.slug === 'ebm-001-en'), 'katalog: EBM 001 EN przy EBM 001');
}

// 4. Wczytywanie kursu: błąd sieci odrzuca wszystkich czekających i nie blokuje następnej próby; adres spoza katalogu to brak kursu
(async () => {
  const skrypty = [], slug = KATALOG.kursy[0].slug;
  document.getElementById = id => skrypty.find(s => s.id === id) || null;
  document.createElement = () => ({ remove() { skrypty.splice(skrypty.indexOf(this), 1); } });
  document.head = { appendChild: s => skrypty.push(s) };
  const wynik = p => Promise.race([p.then(k => k.slug, () => 'błąd'), new Promise(r => setTimeout(r, 50, 'wisi'))]);
  const pierwsze = [api.KURSY.wez(slug), api.KURSY.wez(slug)].map(wynik);
  ok(skrypty.length === 1, 'KURSY.wez: jeden skrypt na kurs');
  skrypty[0].onerror();
  ok((await Promise.all(pierwsze)).every(x => x === 'błąd'), 'KURSY.wez: błąd sieci odrzuca wszystkich czekających');
  const druga = wynik(api.KURSY.wez(slug));
  ok(skrypty.length === 1, 'KURSY.wez: po błędzie kolejna próba wczytuje plik od nowa');
  api.KURSY.dodaj({ slug, chapters: [] });
  ok(await druga === slug, 'KURSY.wez: druga próba oddaje kurs');
  ok(await wynik(api.KURSY.wez('constructor')) === 'błąd', 'KURSY.wez: adres #/constructor to brak kursu');
})().catch(e => ok(false, 'KURSY.wez: ' + e.message)).then(() => {
if (bledy) { console.error(`\n${bledy} błędów`); process.exit(1); }
console.log('✓ wszystkie testy przeszły');
});
