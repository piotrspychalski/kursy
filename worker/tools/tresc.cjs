// Płatna treść kursów dla Workera: z prywatnego repo kursy-tresc (content/<slug>/)
// zapisuje src/tresc.gen.js (cennik z produkty.json oraz teksty, quizy, załączniki i filmy lekcji spoza podglądu) oraz listę plików
// (obrazki, załączniki) do wgrania do KV: src/pliki.txt (ścieżka lokalna → klucz R2 <slug>/img|pliki/<nazwa>).
// Użycie: node tools/tresc.cjs    (bez zależności; uruchamiany przed wrangler dev/deploy)
const fs = require('fs'), path = require('path');
const W = path.resolve(__dirname, '..');
// Płatne kursy są w prywatnym repo kursy-tresc (TRESC=<katalog repo>, domyślnie ../kursy-tresc obok kursy/), układ content/<slug>/
const ZRODLO = path.join(process.env.TRESC ? path.resolve(process.env.TRESC) : path.resolve(W, '..', '..', 'kursy-tresc'), 'content');
const PROD = JSON.parse(fs.readFileSync(process.env.PRODUKTY ? path.resolve(process.env.PRODUKTY) : path.join(W, 'produkty.json'), 'utf8'));
const WYJSCIE = process.env.TRESC_WYJSCIE ? path.resolve(process.env.TRESC_WYJSCIE) : path.join(W, 'src');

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
const brak = pliki.filter(([p]) => !fs.existsSync(p));
if (brak.length) { console.error('tresc: brak plików:\n  ' + brak.map(x => x[0]).join('\n  ')); process.exit(1); }
const unik = [...new Map(pliki.map(x => [x[1], x])).values()];
fs.writeFileSync(path.join(WYJSCIE, 'tresc.gen.js'), `// WYGENEROWANE przez tools/tresc.cjs — nie edytuj\nexport const PRODUKTY = ${JSON.stringify(PROD)};\nexport default ${JSON.stringify(tresc)};\n`);
fs.writeFileSync(path.join(WYJSCIE, 'pliki.txt'), unik.map(([p, k]) => `${p}\t${k}`).join('\n') + (unik.length ? '\n' : ''));
console.log(`tresc: src/tresc.gen.js · plików do KV: ${unik.length}`);
