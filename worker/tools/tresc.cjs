// Płatna treść kursów dla Workera: z prywatnego repo kursy-tresc (content/<slug>/)
// zapisuje src/tresc.gen.js (cennik z produkty.json oraz teksty, quizy, załączniki i filmy lekcji spoza podglądu) oraz listę plików
// (obrazki, załączniki) do wgrania do KV: src/pliki.txt (ścieżka lokalna → klucz R2 <slug>/img|pliki/<nazwa>).
// Użycie: node tools/tresc.cjs    (bez zależności; uruchamiany przed wrangler dev/deploy)
const fs = require('fs'), path = require('path');
const minutyWideo = require('../../tools/minuty_wideo.cjs');
const W = path.resolve(__dirname, '..');
// Płatne kursy są w prywatnym repo kursy-tresc (TRESC=<katalog repo>, domyślnie ../kursy-tresc obok kursy/), układ content/<slug>/
const ZRODLO = path.join(process.env.TRESC ? path.resolve(process.env.TRESC) : path.resolve(W, '..', '..', 'kursy-tresc'), 'content');
const PROD = JSON.parse(fs.readFileSync(process.env.PRODUKTY ? path.resolve(process.env.PRODUKTY) : path.join(W, 'produkty.json'), 'utf8'));
// Kursy publiczne (EBM 001): ich program też trafia do Workera (zapis postępu i certyfikaty)
const PUBLICZNE = process.env.PUBLICZNE ? path.resolve(process.env.PUBLICZNE) : path.resolve(W, '..', 'content');
const WYJSCIE = process.env.TRESC_WYJSCIE ? path.resolve(process.env.TRESC_WYJSCIE) : path.join(W, 'src');

// Wersje językowe (wersje: slug wersji → slug bazowy): zamknięte jak kurs bazowy; bez treści w kursy-tresc — pomijamy
{
  const zw = {};
  for (const [w, b] of Object.entries(PROD.wersje || {})) {
    if (!fs.existsSync(path.join(ZRODLO, w, 'course.json'))) { console.log(`tresc: wersja ${w} (→ ${b}) pominięta — brak treści`); continue; }
    zw[w] = b;
    if ((PROD.logowanie || []).includes(b)) PROD.logowanie = [...PROD.logowanie, w]; else PROD.platne = [...(PROD.platne || []), w];
  }
  PROD.wersje = zw;
}
const tresc = {}, pliki = [];
// Kursy płatne i darmowe po zalogowaniu: lekcje spoza podglądu wydaje tylko Worker
for (const slug of [...(PROD.platne || []), ...(PROD.logowanie || [])]) {
  const plik = path.join(ZRODLO, slug, 'course.json');
  if (!fs.existsSync(plik)) { console.error(`tresc: brak ${plik}`); process.exit(1); }
  const c = JSON.parse(fs.readFileSync(plik, 'utf8'));
  const wideo = fs.existsSync(path.join(ZRODLO, slug, 'wideo.json')) ? JSON.parse(fs.readFileSync(path.join(ZRODLO, slug, 'wideo.json'), 'utf8')) : {};
  const wolne = new Set((PROD.podglad || {})[slug] || []);
  const lekcje = {}, filmy = {};
  for (const l of c.chapters.flatMap(ch => ch.lessons)) {
    if (wolne.has(l.id)) continue;
    const t = {};
    if (l.html) t.html = l.html;
    if (l.quiz) t.quiz = l.quiz;
    if (l.files && l.files.length) t.files = l.files;
    lekcje[l.id] = t;
    // Film lekcji (<id>) i filmy wplecione w jej tekst (<id>-wN)
    for (const [id, v] of Object.entries(wideo)) if (v.bunny && (id === l.id || id.startsWith(l.id + '-w'))) filmy[id] = v.bunny;
    for (const m of (l.html || '').matchAll(/src="img\/([^"]+)"/g)) pliki.push([path.join(ZRODLO, slug, 'img', m[1]), `${slug}/img/${m[1]}`]);
    for (const f of t.files || []) pliki.push([path.join(ZRODLO, slug, 'pliki', f.file), `${slug}/pliki/${f.file}`]);
  }
  tresc[slug] = { lekcje, wideo: filmy };
  console.log(`tresc: ${slug} — zamkniętych lekcji ${Object.keys(lekcje).length}, filmów ${Object.keys(filmy).length}`);
}
// Program każdego kursu dla zapisu postępu i certyfikatów (src/certyfikaty.js): lista lekcji i ich tytuły (panel /admin/), klucze quizów
// (indeksy poprawnych odpowiedzi), wyjaśnienia (why, wydawane po zaliczeniu), minimalny czas w lekcji, tytuł i minuty wideo. Klucze quizów zostają w Workerze, quizy ocenia serwer.
const program = {};
const zamkniete = new Set([...(PROD.platne || []), ...(PROD.logowanie || [])]);
const katalogi = [...zamkniete].map(s => [s, path.join(ZRODLO, s)]);
if (fs.existsSync(PUBLICZNE)) for (const d of fs.readdirSync(PUBLICZNE).sort())
  if (!zamkniete.has(d) && fs.existsSync(path.join(PUBLICZNE, d, 'course.json'))) katalogi.push([d, path.join(PUBLICZNE, d)]);
for (const [slug, dir] of katalogi) {
  const c = JSON.parse(fs.readFileSync(path.join(dir, 'course.json'), 'utf8'));
  const ls = c.chapters.flatMap(ch => ch.lessons), quizy = {}, why = {}, min = {};
  const wj = path.join(dir, 'wideo.json'), wideo = fs.existsSync(wj) ? JSON.parse(fs.readFileSync(wj, 'utf8')) : {};
  // Minimalny czas w lekcji (s), po którym serwer przyjmuje „ukończona”: film — 40% długości (odtwarzacz zalicza po 90%,
  // przy 2x to 45% czasu rzeczywistego; zapas na opóźnienia),
  // tekst — 0,8 progu auto-zaliczenia odtwarzacza (06-lekcja.js: min(45, max(5, słowa/6)) s), quiz — 0 (liczy /api/quiz)
  for (const l of ls) {
    if (l.type === 'quiz') continue;
    const film = l.type === 'video' && wideo[l.id] && wideo[l.id].bunny && l.duration;
    const slowa = String(l.html || '').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
    const s = film ? Math.floor(l.duration * 0.4) : Math.floor(0.8 * Math.min(45, Math.max(5, slowa / 6)));
    if (s > 0) min[l.id] = s;
  }
  for (const l of ls) if (l.quiz && l.quiz.length) {
    quizy[l.id] = l.quiz.map(q => q.choices.map((x, i) => x.ok ? i : -1).filter(i => i >= 0));
    if (l.quiz.some(q => q.why)) why[l.id] = l.quiz.map(q => q.why || '');
  }
  program[slug] = { tytul: c.title, lang: c.lang || 'pl', lekcje: ls.map(l => l.id), tytuly: Object.fromEntries(ls.map(l => [l.id, l.title || l.id])), quizy, why, min, wideoMin: minutyWideo(c, wideo) };
}
// Kurs bazowy wersji językowej (jeden certyfikat na kurs, decyzja Piotra 14.12): płatne z produkty.json „wersje”,
// otwarte (np. ebm-001-en) po przyrostku -<lang>, gdy kurs bez przyrostka istnieje
for (const [slug, p] of Object.entries(program)) {
  const b = (PROD.wersje || {})[slug] || (p.lang !== 'pl' && slug.endsWith('-' + p.lang) && program[slug.slice(0, -p.lang.length - 1)] ? slug.slice(0, -p.lang.length - 1) : null);
  if (b && b !== slug) p.baza = b;
}
const brak = pliki.filter(([p]) => !fs.existsSync(p));
if (brak.length) { console.error('tresc: brak plików:\n  ' + brak.map(x => x[0]).join('\n  ')); process.exit(1); }
const unik = [...new Map(pliki.map(x => [x[1], x])).values()];
// zapis tylko przy zmianie: wrangler dev obserwuje src/ i inaczej przebudowuje się w kółko
const zapisz = (f, t) => { const p = path.join(WYJSCIE, f); if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== t) fs.writeFileSync(p, t); };
zapisz('tresc.gen.js', `// WYGENEROWANE przez tools/tresc.cjs — nie edytuj\nexport const PRODUKTY = ${JSON.stringify(PROD)};\nexport const PROGRAM = ${JSON.stringify(program)};\nexport default ${JSON.stringify(tresc)};\n`);
zapisz('pliki.txt', unik.map(([p, k]) => `${p}\t${k}`).join('\n') + (unik.length ? '\n' : ''));
console.log(`tresc: src/tresc.gen.js · plików do KV: ${unik.length}`);
