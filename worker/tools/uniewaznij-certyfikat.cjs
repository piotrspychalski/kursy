#!/usr/bin/env node
// Unieważnienie certyfikatu (na prośbę osoby, Regulamin § 8 ust. 6) w KV DOSTEP. Uruchamia właściciel konta (wrangler login).
// Z zapisu cert:<numer> zostają tylko numer, „nieważny” i język strony; imię i nazwisko, kurs i data znikają bez śladu i nie
// da się ich odtworzyć. Numer przestaje być też widoczny jako wydany na koncie (certyfikaty.js, wydanyCertyfikat).
// Użycie: node tools/uniewaznij-certyfikat.cjs <numer>                → podgląd, nic nie zmienia
//         node tools/uniewaznij-certyfikat.cjs <numer> --uniewaznij   → unieważnia
//         dodaj --local, żeby działać na lokalnym KV (`wrangler dev`)
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const W = path.resolve(__dirname, '..');
const arg = process.argv.slice(2), lok = arg.includes('--local') ? '--local' : '--remote';
const nr = String(arg.find(a => !a.startsWith('--')) || '').trim().toUpperCase();
if (!/^HOEBM-[A-Z0-9]{2,8}-\d{2}-[2-9A-HJKMNP-Z]{6}$/.test(nr) || arg.some(a => a.startsWith('--') && !['--uniewaznij', '--local'].includes(a))) {
  console.error('Użycie: node tools/uniewaznij-certyfikat.cjs HOEBM-302-26-XXXXXX [--uniewaznij] [--local]'); process.exit(2);
}
const wr = a => execFileSync('npx', ['--yes', 'wrangler@4', 'kv', 'key', ...a, '--binding', 'DOSTEP', lok], { cwd: W, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const czytaj = () => JSON.parse(wr(['get', 'cert:' + nr, '--text']));
let c;
try { c = czytaj(); } catch (e) { console.error(`Brak certyfikatu ${nr} w KV (albo błąd wranglera).`); process.exit(1); }
const pusty = { nr, wazny: false, lang: c.lang || 'pl' }, czysty = x => JSON.stringify(x) === JSON.stringify(pusty);
if (czysty(c)) { console.log(`${nr}: już unieważniony, bez danych osoby.`); process.exit(0); }
console.log(`${nr}: ${c.wazny === false ? 'unieważniony, ale z danymi osoby' : 'ważny'}; ${c.imie || '(bez imienia)'}; ${c.tytul || c.kurs || '(bez kursu)'}`);
if (!arg.includes('--uniewaznij')) { console.log('To tylko podgląd. Żeby unieważnić i usunąć dane osoby, dodaj --uniewaznij (nie da się cofnąć).'); process.exit(0); }
try { wr(['put', 'cert:' + nr, JSON.stringify(pusty)]); } catch (e) { console.error('Zapis się nie powiódł. Uruchom podgląd i sprawdź, czy certyfikat jest dalej ważny.'); process.exit(1); }
console.log('Unieważniony. W zapisie zostały tylko numer i informacja, że jest nieważny.');
