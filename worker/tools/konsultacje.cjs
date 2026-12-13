#!/usr/bin/env node
// Konsultacje kursanta (prawo z zakupu i zużycie) w KV DOSTEP. Uruchamia właściciel konta (wrangler login).
// Użycie: node tools/konsultacje.cjs <email>                         → ile kupione, wykorzystane, zostało
//         node tools/konsultacje.cjs <email> --wykorzystaj "opis"    → odnotowuje jedną odbytą konsultację (1 h)
//         dodaj --local, żeby działać na lokalnym KV (`wrangler dev`)
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const W = path.resolve(__dirname, '..');
const arg = process.argv.slice(2), lok = arg.includes('--local') ? '--local' : '--remote';
const email = String(arg.find(a => !a.startsWith('--')) || '').trim().toLowerCase();
const iW = arg.indexOf('--wykorzystaj'), opis = iW >= 0 ? String(arg[iW + 1] || '').trim() : null;
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || (iW >= 0 && !opis)) {
  console.error('Użycie: node tools/konsultacje.cjs <email> [--wykorzystaj "opis"] [--local]'); process.exit(2);
}
const wr = a => execFileSync('npx', ['--yes', 'wrangler@4', 'kv', 'key', ...a, '--binding', 'DOSTEP', lok], { cwd: W, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
let rek;
try { rek = JSON.parse(wr(['get', 'u:' + email, '--text'])); }
catch (e) { console.error(`Brak konta ${email} w KV (albo błąd wranglera).`); process.exit(1); }
const k = rek.konsultacje || { kupione: 0, wykorzystane: 0, zakupy: [], wizyty: [] };
const pokaz = () => {
  console.log(`${email}: kupione ${k.kupione}, wykorzystane ${k.wykorzystane}, zostało ${Math.max(0, k.kupione - k.wykorzystane)}`);
  for (const w of k.wizyty || []) console.log(`  ${new Date(w.kiedy * 1000).toLocaleDateString('pl-PL')}  ${w.opis}`);
};
if (opis === null) { pokaz(); process.exit(0); }
if (k.wykorzystane >= k.kupione) { pokaz(); console.error('Brak niewykorzystanych konsultacji.'); process.exit(1); }
k.wykorzystane += 1; (k.wizyty = k.wizyty || []).push({ kiedy: Math.floor(Date.now() / 1000), opis });
rek.konsultacje = k;
const plik = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'konsultacje-')), 'u.json');
fs.writeFileSync(plik, JSON.stringify(rek));
wr(['put', 'u:' + email, '--path', plik]);
fs.rmSync(path.dirname(plik), { recursive: true, force: true });
pokaz();
