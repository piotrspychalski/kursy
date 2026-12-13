// Kursy House of EBM — (c) 2026 Piotr Spychalski, MD, PhD · kod: MIT, treść kursów: wszelkie prawa zastrzeżone
// Użycie: node build.js   (bez zależności)
// Wynik w dist/ (strona houseofebm.com):
//   index.html          strona domowa House of EBM (src/strony/dom.html)
//   404.html            brak strony + przekierowania starych adresów Thinkific (src/strony/404.html)
//   courses/index.html  kursy po angielsku (na razie zapowiedź, src/strony/courses.html)
//   kursy/index.html    kursy po polsku: katalog + odtwarzacz (src/shell.html + src/app/*.js, katalog wpisany do strony)
//   kursy/k/<slug>.js   dane kursu (program, teksty lekcji, quizy), ładowane na żądanie; działa też z file://
//   kursy/img/<slug>/…  obrazki lekcji
//   kursy/media/<slug>/… TYLKO lokalnie: kopie oryginałów wideo z OneDrive (lista w media/zrodla-<slug>.json, kopie
//                       w media/pliki/, oba w .gitignore), żeby podgląd odtwarzał filmy, zanim trafią do Bunny Stream.
//                       Pliki powyżej MEDIA_MAX_MB (domyślnie 200) są pomijane. W CI tego katalogu nie ma.
const fs = require('fs'), path = require('path'), os = require('os');
const R = __dirname, DIST = process.env.DIST ? path.resolve(process.env.DIST) : path.join(R, 'dist'), OUT = path.join(DIST, 'kursy');  // DIST=… : inny katalog wyniku (testy)
const read = f => fs.readFileSync(path.join(R, f), 'utf8');
const must = (s, from, to, what) => { if (!s.includes(from)) { console.error(`build: brak „${what}”`); process.exit(1); } return s.replace(from, to); };
const b64 = f => 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(R, f)).toString('base64');

const site = JSON.parse(read('content/site.json'));
const ONEDRIVE = process.env.ONEDRIVE || path.join(os.homedir(), 'Library/CloudStorage/OneDrive-Personal');
const MEDIA_MAX_MB = +process.env.MEDIA_MAX_MB || 200;
const slugs = fs.readdirSync(path.join(R, 'content')).filter(d => fs.existsSync(path.join(R, 'content', d, 'course.json'))).sort();

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'k'), { recursive: true });

const catalog = [];
let localVideos = 0;
for (const slug of slugs) {
  const c = JSON.parse(read(`content/${slug}/course.json`));
  const wideo = fs.existsSync(path.join(R, 'content', slug, 'wideo.json')) ? JSON.parse(read(`content/${slug}/wideo.json`)) : {};
  // Źródła wideo: Bunny Stream (publiczne id z content/<slug>/wideo.json) albo lokalny plik (tylko na tym komputerze)
  const media = {};
  for (const [id, v] of Object.entries(wideo)) if (v.bunny) media[id] = { bunny: v.bunny };
  const zr = path.join(R, 'media', `zrodla-${slug}.json`);
  if (fs.existsSync(zr) && fs.existsSync(ONEDRIVE)) {
    for (const [id, v] of Object.entries(JSON.parse(fs.readFileSync(zr, 'utf8')))) {
      if (media[id]) continue;
      const src = path.join(ONEDRIVE, v.onedrive);
      if (!fs.existsSync(src)) { console.warn(`  ${slug} ${id}: brak pliku ${v.onedrive}`); continue; }
      const size = fs.statSync(src).size;
      if (size > MEDIA_MAX_MB * 1048576) { console.warn(`  ${slug} ${id}: pominięte w podglądzie (${Math.round(size / 1048576)} MB > ${MEDIA_MAX_MB} MB)`); continue; }
      const rel = `media/${slug}/${id}${path.extname(src).toLowerCase()}`;
      const kopia = path.join(R, 'media', 'pliki', slug, path.basename(rel));
      if (!fs.existsSync(kopia) || fs.statSync(kopia).size !== size) {
        fs.mkdirSync(path.dirname(kopia), { recursive: true });
        fs.copyFileSync(src, kopia);
      }
      fs.mkdirSync(path.dirname(path.join(OUT, rel)), { recursive: true });
      fs.symlinkSync(kopia, path.join(OUT, rel));
      media[id] = { file: rel };
      localVideos++;
    }
  }
  const lessons = c.chapters.flatMap(ch => ch.lessons);
  const missingImg = [];
  for (const l of lessons) for (const m of (l.html || '').matchAll(/src="img\/([^"]+)"/g))
    if (!fs.existsSync(path.join(R, 'content', slug, 'img', m[1]))) missingImg.push(`${l.id}: ${m[1]}`);
  if (missingImg.length) { console.error(`build: ${slug} — brak obrazków:\n  ` + missingImg.join('\n  ')); process.exit(1); }
  // Ścieżki obrazków względem dist/kursy/index.html
  for (const l of lessons) if (l.html) l.html = l.html.replace(/src="img\//g, `src="img/${slug}/`);
  fs.cpSync(path.join(R, 'content', slug, 'img'), path.join(OUT, 'img', slug), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'k', `${slug}.js`), `KURSY.dodaj(${JSON.stringify({ ...c, media })});\n`);
  catalog.push({ slug, title: c.title, lang: c.lang, summary: c.summary, chapters: c.chapters.length, lessons: lessons.length,
    videoMin: Math.round(lessons.reduce((s, l) => s + (l.duration || 0), 0) / 60) });
}

const app = fs.readdirSync(path.join(R, 'src/app')).filter(f => f.endsWith('.js')).sort()
  .map(f => `// ── src/app/${f}\n` + read(`src/app/${f}`)).join('\n');
let html = read('src/shell.html');
html = must(html, '/*APP*/', () => app, '/*APP*/');
html = must(html, '%KATALOG%', () => JSON.stringify({ kursy: catalog, zapowiedzi: site.zapowiedzi || [], bunnyLibrary: site.bunnyLibrary || null }), '%KATALOG%');
html = must(html, '%LOGO%', () => b64('assets/logo.svg'), '%LOGO%');
html = must(html, '%FAVICON%', () => b64('assets/favicon.svg'), '%FAVICON%');
html = must(html, '%VERSION%', () => require('./package.json').version, '%VERSION%');
fs.writeFileSync(path.join(OUT, 'index.html'), html);

// Strony wokół kursów: strona domowa, kursy po angielsku, 404. Wspólne znaczniki: logo, favicon, wersja, lista kursów.
const listaKursow = catalog.filter(c => c.lang === 'pl').map(c => `<li><a href="kursy/#/${c.slug}">${c.title.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</a></li>`).join('');
for (const [src, dst] of [['src/strony/dom.html', 'index.html'], ['src/strony/courses.html', 'courses/index.html'], ['src/strony/404.html', '404.html']]) {
  let h = read(src);
  h = h.replaceAll('%LOGO%', b64('assets/logo.svg')).replaceAll('%FAVICON%', b64('assets/favicon.svg')).replaceAll('%VERSION%', require('./package.json').version);
  if (src.endsWith('dom.html')) h = must(h, '%KURSY_PL%', () => listaKursow, '%KURSY_PL%');
  if (/%[A-Z_]+%/.test(h)) { console.error(`build: ${src} — niepodmieniony znacznik ${h.match(/%[A-Z_]+%/)[0]}`); process.exit(1); }
  fs.mkdirSync(path.dirname(path.join(DIST, dst)), { recursive: true });
  fs.writeFileSync(path.join(DIST, dst), h);
}
console.log(`dist/kursy/index.html ${Math.round(html.length / 1024)} KB · kursy: ${catalog.map(c => `${c.slug} (${c.lessons} lekcji)`).join(', ')} · wideo lokalne: ${localVideos}`);
