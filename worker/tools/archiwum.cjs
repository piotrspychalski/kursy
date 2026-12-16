#!/usr/bin/env node
// Skrócony zapis zakupów i zgód usuniętego konta (arch:<email>:<znacznik> w KV DOSTEP). Tylko odczyt. Uruchamia właściciel
// (wrangler login) na wniosek tej osoby albo przy roszczeniu (Polityka prywatności 3.3). Zapis kasuje się sam.
// Użycie: node tools/archiwum.cjs <email> [--local]   (--local: lokalne KV z `wrangler dev`)
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const arg = process.argv.slice(2), lok = arg.includes('--local') ? '--local' : '--remote';
const email = String(arg.find(a => !a.startsWith('--')) || '').trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { console.error('Użycie: node tools/archiwum.cjs <email> [--local]'); process.exit(2); }
const wr = a => execFileSync('npx', ['--yes', 'wrangler@4', 'kv', 'key', ...a, '--binding', 'DOSTEP', lok], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const klucze = JSON.parse(wr(['list', '--prefix', `arch:${email}:`]));
if (!klucze.length) console.log(`Brak zapisu dla ${email}.`);
for (const k of klucze) {
  console.log(`\n${k.name} · kasuje się ${new Date(k.expiration * 1000).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' })}`);
  console.log(JSON.stringify(JSON.parse(wr(['get', k.name, '--text'])), null, 2));
}
