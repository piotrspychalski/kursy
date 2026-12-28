// Kursy House of EBM — (c) 2026 Piotr Spychalski, MD, PhD · kod: MIT, treść kursów: wszelkie prawa zastrzeżone
// Użycie: node build.js   (bez zależności)
// Wynik w dist/ (strona houseofebm.com):
//   index.html          strona domowa House of EBM (src/strony/dom.html)
//   404.html            brak strony + przekierowania starych adresów Thinkific (src/strony/404.html)
//   courses/index.html  katalog po angielsku: ta sama strona co kursy/ z <html lang="en"> i nagłówkiem z src/courses-meta.html
//   kursy/index.html    kursy po polsku: katalog + odtwarzacz (src/shell.html + src/app/*.js, katalog wpisany do strony)
//   kursy/k/<slug>.js   dane kursu (program, teksty lekcji, quizy), ładowane na żądanie; działa też z file://
//   kursy/img/<slug>/…  obrazki lekcji
//   kursy/pliki/<slug>/… załączniki lekcji do pobrania (content/<slug>/pliki/, lekcja: "files": [{name, file, size}])
//   kursy/media/<slug>/… TYLKO lokalnie: kopie oryginałów wideo z OneDrive (lista w media/zrodla-<slug>.json, kopie
//                       w media/pliki/, oba w .gitignore), żeby podgląd odtwarzał filmy, zanim trafią do Bunny Stream.
//                       Pliki powyżej MEDIA_MAX_MB (domyślnie 200) są pomijane. W CI tego katalogu nie ma.
// Kursy zamknięte (worker/produkty.json, inna ścieżka: PRODUKTY=…): {"platne": [slug], "logowanie": [slug],
//   "podglad": {slug: [id lekcji]}, "produkty": {slug: {nazwa, cena, waluta}}}. "logowanie" = darmowe po zalogowaniu,
//   "platne" = po zakupie; w katalogu kurs dostaje "dostep": "logowanie" | "platny", a jego lekcje spoza podglądu
//   "platna": true (treść u workera). Treść kursów zamkniętych leży TYLKO w prywatnym repo kursy-tresc
//   (TRESC=…, domyślnie ../kursy-tresc, układ jak content/), bo to repo jest publiczne. Budowa pilnuje obu stron:
//   kurs z kursy-tresc musi być płatny, a płatny kurs nie może mieć treści w publicznym content/.
//   Na stronę (k/<slug>.js) lekcje spoza podglądu trafiają tylko jako program (tytuł, typ, czas) z "platna": true,
//   bez html, quizu, załączników i wideo; obrazki i załączniki tylko te, których używają lekcje darmowe.
//   Pełne lekcje płatne wydaje worker: jego generator (worker/tools/tresc.cjs) czyta to samo kursy-tresc i produkty.json.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const minutyWideo = require('./tools/minuty_wideo.cjs');
const R = __dirname, DIST = process.env.DIST ? path.resolve(process.env.DIST) : path.join(R, 'dist'), OUT = path.join(DIST, 'kursy');  // DIST=… : inny katalog wyniku (testy)
const read = f => fs.readFileSync(path.join(R, f), 'utf8');
const stop = msg => { console.error('build: ' + msg); process.exit(1); };
const must = (s, from, to, what) => { if (!s.includes(from)) stop(`brak „${what}”`); return s.replace(from, to); };
const b64 = f => 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(R, f)).toString('base64');
const LOGO = b64('assets/logo.svg'), FAVICON = b64('assets/favicon.svg'), WERSJA = require('./package.json').version;
const skrot = js => `sha256-${crypto.createHash('sha256').update(js, 'utf8').digest('base64')}`;  // CSP: skrypt wpisany w stronę

const site = JSON.parse(read('content/site.json'));
// Terminy kursów EN (site.json → terminyEN): jedno miejsce do zmiany, znaczniki %TERMIN_<klucz>_PL% i %TERMIN_<klucz>_EN%
const terminy = s => s.replace(/%TERMIN_([A-Z0-9_]+?)_(PL|EN)%/g, (z, k, j) => {
  const t = (site.terminyEN || {})[k];
  if (!t || !t[j.toLowerCase()]) stop(`brak terminu ${z} w content/site.json (terminyEN)`);
  return t[j.toLowerCase()];
});
// Zapowiedź: nazwa bez terminu (ta sama po polsku i angielsku), termin osobno jako {pl, en}
const zapowiedz = ({ termin, ...z }) => {
  if (!termin) return z;
  const t = (site.terminyEN || {})[termin];
  if (!t || !t.pl || !t.en) stop(`zapowiedź ${z.slug}: brak terminu „${termin}” w content/site.json (terminyEN)`);
  return { ...z, termin: t };
};
const PLIK_PRODUKTOW = process.env.PRODUKTY ? path.resolve(process.env.PRODUKTY) : path.join(R, 'worker', 'produkty.json');
const PROD = fs.existsSync(PLIK_PRODUKTOW) ? JSON.parse(fs.readFileSync(PLIK_PRODUKTOW, 'utf8')) : {};
const logowanie = new Set(PROD.logowanie || []), podglad = PROD.podglad || {};
const platne = new Set([...(PROD.platne || []), ...logowanie]);  // wszystkie zamknięte; rodzaj dostępu: logowanie.has(slug)
for (const sl of PROD.platne || []) if (logowanie.has(sl)) stop(`produkty.json — ${sl} jest i w "platne", i w "logowanie"`);
const ONEDRIVE = process.env.ONEDRIVE || path.join(os.homedir(), 'Library/CloudStorage/OneDrive-Personal');
const MEDIA_MAX_MB = +process.env.MEDIA_MAX_MB || 200;
const TRESC = process.env.TRESC ? path.resolve(process.env.TRESC) : path.join(R, '..', 'kursy-tresc');
// Skąd jest każdy kurs: publiczne content/ albo prywatne kursy-tresc/content/
const zrodlo = {};
for (const [baza, prywatny] of [[path.join(R, 'content'), false], [path.join(TRESC, 'content'), true]]) {
  if (!fs.existsSync(baza)) continue;
  for (const d of fs.readdirSync(baza)) if (fs.existsSync(path.join(baza, d, 'course.json'))) {
    if (zrodlo[d]) stop(`kurs ${d} jest i w publicznym content/, i w kursy-tresc`);
    zrodlo[d] = { dir: path.join(baza, d), prywatny };
  }
}
const slugs = Object.keys(zrodlo).sort();
// Wersje językowe (produkty.json → wersje: slug wersji → slug kursu bazowego): zamknięte tak jak kurs bazowy, bez własnej ceny.
// Wersję bez treści w kursy-tresc pomijamy (wpis może trafić do cennika przed scaleniem treści).
const wersje = {};
for (const [w, b] of Object.entries(PROD.wersje || {})) {
  if (!platne.has(b)) stop(`produkty.json — wersja ${w} wskazuje ${b}, którego nie ma w "platne" ani "logowanie"`);
  if (platne.has(w)) stop(`produkty.json — ${w} jest i w "wersje", i w "platne"/"logowanie"`);
  if (!slugs.includes(w)) { console.log(`build: wersja ${w} (→ ${b}) pominięta — brak jej treści`); continue; }
  wersje[w] = b; platne.add(w); if (logowanie.has(b)) logowanie.add(w);
}
for (const sl of slugs) {
  if (zrodlo[sl].prywatny && !platne.has(sl)) stop(`${sl} jest w prywatnym kursy-tresc, ale nie ma go w produkty.json → platne ani logowanie (jego treść trafiłaby na publiczną stronę)`);
  if (!zrodlo[sl].prywatny && platne.has(sl)) stop(`${sl} jest zamknięty (platne/logowanie), a jego treść leży w publicznym repo (content/${sl}); przenieś ją do kursy-tresc`);
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'k'), { recursive: true });

for (const sl of [...platne, ...Object.keys(podglad).filter(sl => !(sl in (PROD.wersje || {})) || sl in wersje)]) if (!slugs.includes(sl)) stop(`produkty.json — nieznany kurs „${sl}” (brak w content/ i w kursy-tresc)` + (fs.existsSync(TRESC) ? '' : ` — nie ma katalogu ${TRESC}: sklonuj prywatne kursy-tresc (w CI: sekret KURSY_TRESC_TOKEN)`));
// Tylko pola publiczne: nazwa i cena do pokazania w katalogu (identyfikatory Stripe i sekrety zostają w workerze)
const produkty = {};
// Ceny w euro (strony angielskie) dopiero po włączeniu "cenyEUR": true; wcześniej w katalogu ich nie ma
const cenyEUR = PROD.cenyEUR === true;
for (const [sl, v] of Object.entries(PROD.produkty || {})) produkty[sl] = { nazwa: v.nazwa, cena: v.cena, waluta: v.waluta, ...(cenyEUR && v.cena_eur > 0 ? { cena_eur: v.cena_eur } : {}) };

const catalog = [];
let localVideos = 0;
for (const slug of slugs) {
  const dir = zrodlo[slug].dir;
  const c = JSON.parse(fs.readFileSync(path.join(dir, 'course.json'), 'utf8'));
  const wideo = fs.existsSync(path.join(dir, 'wideo.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'wideo.json'), 'utf8')) : {};
  // Minuty wideo: filmy lekcji (duration) i filmy wplecione w tekst (<id>-wN, długość „s” w wideo.json)
  const wideoMin = minutyWideo(c, wideo);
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
  // Wideo lekcji, których nie ma w kursie (np. ukrytych w poprawkach), nie trafia na stronę
  for (const id of Object.keys(media)) if (!lessons.some(l => id === l.id || id.startsWith(l.id + '-'))) delete media[id];
  const missingImg = [];
  for (const l of lessons) for (const m of (l.html || '').matchAll(/src="img\/([^"]+)"/g))
    if (!fs.existsSync(path.join(dir, 'img', m[1]))) missingImg.push(`${l.id}: ${m[1]}`);
  if (missingImg.length) stop(`${slug} — brak obrazków:\n  ` + missingImg.join('\n  '));
  // Ścieżki obrazków względem dist/kursy/index.html
  for (const l of lessons) if (l.html) l.html = l.html.replace(/src="img\//g, `src="img/${slug}/`);
  const zalaczniki = lessons.flatMap(l => (l.files || []).map(f => [l.id, f.file]));
  const zleZal = zalaczniki.filter(([, f]) => !f || /[\\/]|^\./.test(f) || !fs.existsSync(path.join(dir, 'pliki', f)));
  if (zleZal.length) stop(`${slug} — brak załączników albo zła nazwa:\n  ` + zleZal.map(([id, f]) => `${id}: ${f}`).join('\n  '));
  // Kurs płatny: poza podglądem zostaje sam program lekcji
  const platny = platne.has(slug);
  if (platny) {
    const wolne = new Set(podglad[slug] || []);
    for (const id of wolne) if (!lessons.some(l => l.id === id)) stop(`produkty.json — ${slug} nie ma lekcji ${id}`);
    for (const l of lessons) if (!wolne.has(l.id)) {
      // Na stronę sam program; pełną lekcję wydaje worker
      l.platna = true; delete l.html; delete l.quiz; delete l.files;
      for (const id of Object.keys(media)) if (id === l.id || id.startsWith(l.id + '-')) delete media[id];
    }
  }
  // Quizy bez kluczy (ok) i wyjaśnień (why) we wszystkich kursach, także otwartych: odpowiedzi ocenia Worker
  // (POST /api/quiz, także bez logowania), więc kluczy nie da się przepisać z pliku kursu po certyfikat
  for (const l of lessons) if (l.quiz) l.quiz = l.quiz.map(({ why, choices, ...q }) => ({ ...q, choices: choices.map(({ ok, ...x }) => x) }));
  const uzyte = {
    img: new Set(lessons.flatMap(l => [...(l.html || '').matchAll(/src="img\/[^/"]+\/([^"]+)"/g)].map(m => m[1]))),
    pliki: new Set(lessons.flatMap(l => (l.files || []).map(f => f.file))),
  };
  for (const d of ['img', 'pliki']) {
    const src = path.join(dir, d);
    if (!fs.existsSync(src)) continue;
    if (!platny) { fs.cpSync(src, path.join(OUT, d, slug), { recursive: true }); continue; }
    for (const f of uzyte[d]) { fs.mkdirSync(path.join(OUT, d, slug), { recursive: true }); fs.copyFileSync(path.join(src, f), path.join(OUT, d, slug, f)); }
  }
  fs.writeFileSync(path.join(OUT, 'k', `${slug}.js`), `KURSY.dodaj(${JSON.stringify({ ...c, media, wideoMin })});\n`);
  catalog.push({ slug, title: c.title, lang: c.lang, summary: c.summary, chapters: c.chapters.length, lessons: lessons.length, ...(platny && { dostep: logowanie.has(slug) ? 'logowanie' : 'platny' }),
    videoMin: wideoMin });
}

// Licznik GoatCountera (content/site.json "goatcounter": kod strony, np. "houseofebm") — bez ciasteczek, bez danych osobowych.
// Liczy adres bez ?zapytania (tam bywa link logowania albo numer certyfikatu); w kursach także #/kurs/lekcja, przy każdej zmianie.
// Skrypt licznika jest nasz (src/publiczne/gc.js, kopia count.js z GoatCountera bez wysyłania ?zapytania) — obcy skrypt na tej
// domenie miałby dostęp do sesji w localStorage. Odnośnik z własnej strony (referrer) nie jest wysyłany.
// Panel /admin/ nie ma licznika. Statystyki czyta panel /admin/ przez Workera (sekret GOATCOUNTER_TOKEN).
const licznik = h => {
  if (!site.goatcounter) return h;
  if (!/^[a-z0-9-]+$/.test(site.goatcounter)) stop('content/site.json — zły kod "goatcounter"');
  const js = `<script>window.goatcounter={path:function(){return location.pathname+(/^#\\/[\\w\\-/]*$/.test(location.hash)?location.hash:'')},` +
    `referrer:function(r){try{return new URL(r).host===location.host?'':r}catch(e){return ''}}};` +
    `addEventListener('hashchange',function(){window.goatcounter.count&&window.goatcounter.count({path:window.goatcounter.path()})})</script>` +
    `<script data-goatcounter="https://${site.goatcounter}.goatcounter.com/count" async src="/gc.js"></script>`;
  if (!h.includes('</head>')) stop('brak </head> dla licznika');
  return h.replace('</head>', js + '\n</head>');
};

// Wspólny pasek wszystkich stron (House of EBM, Sports Academy, SURGITOME, O autorze, Portfolio; PL/EN): src/publiczne/pasek.js
// Strona z <header class="top">: jej menu przechodzi do paska, logo znika (jeden rząd)
const PASEK = '<script src="/pasek.js" data-strona="ebm" data-naglowek="header.top" data-logo=".brand"%TELEFON%></script>', PASEK_SAM = '<script src="/pasek.js" data-strona="ebm"></script>';

// CSP odtwarzacza (GitHub Pages nie ustawia nagłówków, więc <meta>). Skrypty wpisane w stronę dopuszczone skrótem sha256
// liczonym tu, po wstawieniu katalogu; żadnego 'unsafe-inline' dla skryptów, więc HTML lekcji z Workera nie uruchomi
// onclick= ani <script>. Dozwolone: Worker (api), Bunny (iframe), logowanie Google (skrypt ładowany po kliknięciu),
// licznik GoatCountera (wysyłka do <kod>.goatcounter.com), Google Fonts.
// Obrazki z każdego https: (podpisane adresy płatnych treści). frame-ancestors nie działa w <meta>.
const csp = h => {
  const hasze = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(m => `'${skrot(m[1])}'`);
  const api = site.api ? new URL(site.api).origin : 'http://localhost:8787';
  const gc = site.goatcounter ? ` https://${site.goatcounter}.goatcounter.com` : '';
  const zasady = [
    "default-src 'self'",
    `script-src 'self' ${hasze.join(' ')} https://accounts.google.com`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    `connect-src 'self' ${api} https://accounts.google.com${gc}`,
    'frame-src https://iframe.mediadelivery.net https://accounts.google.com',
    "object-src 'none'", "base-uri 'self'", "form-action 'self'",
  ].join('; ');
  const meta = `<meta http-equiv="Content-Security-Policy" content="${zasady}">\n<meta name="referrer" content="strict-origin-when-cross-origin">`;
  return must(h, '<meta charset="utf-8">', `<meta charset="utf-8">\n${meta}`, 'meta charset (CSP)');
};

const JEZYK_JS = read('src/jezyk.js');
const app = `// ── src/jezyk.js\n${JEZYK_JS}\n` + fs.readdirSync(path.join(R, 'src/app')).filter(f => f.endsWith('.js')).sort()
  .map(f => `// ── src/app/${f}\n` + read(`src/app/${f}`)).join('\n');
let html = read('src/shell.html');
html = must(html, '/*APP*/', () => app, '/*APP*/');
html = must(html, '%KATALOG%', () => JSON.stringify({ kursy: catalog, wersje, zewnetrzne: site.zewnetrzne || [], zapowiedzi: (site.zapowiedzi || []).filter(z => !catalog.some(k => k.slug === z.slug)).map(zapowiedz), bunnyLibrary: site.bunnyLibrary || null, api: site.api || null, produkty, ...(cenyEUR ? { cenyEUR, termin302En: ((site.terminyEN || {})['302'] || {}).en || null } : {}) }), '%KATALOG%');
html = must(html, '%PASEK%', () => PASEK.replace('%TELEFON%', ' data-telefon="znak"'), '%PASEK%');
html = must(html, '%LOGO%', LOGO, '%LOGO%');
html = must(html, '%FAVICON%', FAVICON, '%FAVICON%');
html = must(html, '%VERSION%', WERSJA, '%VERSION%');
// Katalog po angielsku (/courses/): te same skrypty i style, inny język i metadane. <base> = kursy/, więc pliki kursów i linki
// „#/kurs” prowadzą do odtwarzacza w /kursy/. Lista w <main> jest dla wyszukiwarek; skrypt zastępuje ją katalogiem.
const h = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
let en = must(html, '<html lang="pl">', '<html lang="en">', '<html lang>');
if (!/<!--META-->[\s\S]*<!--\/META-->/.test(en)) stop('shell.html — brak znaczników META');
en = en.replace(/<!--META-->[\s\S]*<!--\/META-->/, () => `<base href="../kursy/">\n${read('src/courses-meta.html').trim()}`);
en = must(en, '<main id="app"></main>', () => `<main id="app"><div class="strona"><h1>Courses</h1><ul>${catalog.filter(c => c.lang === 'en').map(c => `<li><a href="#/${c.slug}">${h(c.title)}</a>: ${h(c.summary)}</li>`).join('')}</ul></div></main>`, '<main>');
en = en.replace(/<noscript>[\s\S]*?<\/noscript>/, '<noscript><p class="strona">The courses need JavaScript. Please turn it on in your browser.</p></noscript>');
html = html.replace(/<!--\/?META-->/g, '');
fs.mkdirSync(path.join(DIST, 'courses'), { recursive: true });
fs.writeFileSync(path.join(DIST, 'courses', 'index.html'), csp(licznik(en)));
html = licznik(html);
html = csp(html);
fs.writeFileSync(path.join(OUT, 'index.html'), html);

// Strony wokół kursów: strona domowa, 404. Wspólne znaczniki: logo, favicon, wersja, lista kursów.
const listaKursow = catalog.filter(c => c.lang === 'pl').map(c => `<li><a href="kursy/#/${c.slug}">${c.title.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</a></li>`).join('');
// Każda inna src/strony/<nazwa>.html idzie pod /<nazwa>/ (np. prywatnosc, regulamin) — bez zmian w build.js.
const strony = [['src/strony/dom.html', 'index.html'], ['src/strony/404.html', '404.html']];
for (const f of fs.readdirSync(path.join(R, 'src/strony')).sort())
  if (/^[a-z0-9-]+\.html$/.test(f) && !strony.some(([s]) => s.endsWith('/' + f))) {
    const n = f.slice(0, -5);
    if (['kursy', 'courses', 'k', 'img', 'pliki', 'api'].includes(n)) stop(`src/strony/${f} — nazwa zajęta przez kursy`);
    strony.push([`src/strony/${f}`, `${n}/index.html`]);
  }
for (const [src, dst] of strony) {
  let h = terminy(read(src));
  h = h.replaceAll('%LOGO%', LOGO).replaceAll('%FAVICON%', FAVICON).replaceAll('%VERSION%', WERSJA);
  // Dokumenty po polsku: przeglądarka w innym języku przechodzi do wersji angielskiej (src/jezyk.js), z tą samą kotwicą
  const enAdres = { regulamin: 'terms', prywatnosc: 'privacy' }[path.basename(src, '.html')];
  if (enAdres) h = must(h, '<meta charset="utf-8">', () => `<meta charset="utf-8">\n<script>\n(function () {\n${JEZYK_JS}\nif (wolnaAngielska() && !zTejDomeny()) location.replace('../${enAdres}/' + location.search + location.hash);\n})();\n</script>`, `<meta charset> w ${src}`);
  if (src.endsWith('dom.html')) h = must(h, '%KURSY_PL%', () => listaKursow, '%KURSY_PL%');
  if (!src.endsWith('/admin.html')) h = must(licznik(h), '<body>', () => `<body>\n${/<header class="top"/.test(h) ? PASEK.replace('%TELEFON%', /menu-btn/.test(h) ? '' : ' data-telefon="menu"') : PASEK_SAM}`, `<body> w ${src}`);   // licznik i wspólny pasek: wszędzie poza panelem
  else { // CSP panelu: skrót jedynego skryptu w treści strony
    const sk = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    if (sk.length !== 1 || /<script\s[^>]*src=/.test(h)) stop('admin.html — CSP zakłada dokładnie jeden skrypt w treści strony');
    h = must(h, '%CSP_SKRYPT%', () => skrot(sk[0][1]), '%CSP_SKRYPT%');
  }
  if (/%[A-Z_]+%/.test(h)) stop(`${src} — niepodmieniony znacznik ${h.match(/%[A-Z_]+%/)[0]}`);
  fs.mkdirSync(path.dirname(path.join(DIST, dst)), { recursive: true });
  fs.writeFileSync(path.join(DIST, dst), h);
}
// Pliki z src/publiczne/ (robots.txt, sitemap.xml, llms.txt, umowa/*.pdf) trafiają do katalogu głównego bez zmian.
if (fs.existsSync(path.join(R, 'src/publiczne'))) fs.cpSync(path.join(R, 'src/publiczne'), DIST, { recursive: true });
{ const l = path.join(DIST, 'llms.txt'); if (fs.existsSync(l)) fs.writeFileSync(l, terminy(fs.readFileSync(l, 'utf8'))); }
console.log(`dist/kursy/index.html ${Math.round(html.length / 1024)} KB · kursy: ${catalog.map(c => `${c.slug} (${c.lessons} lekcji)`).join(', ')} · wideo lokalne: ${localVideos}`);
