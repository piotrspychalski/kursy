// Testy logiki odtwarzacza bez przeglądarki: node tests/player.js (bez zależności, nie buduje dist/)
// Postęp (ukończenie, cofnięcie, miejsce w filmie, czyszczenie), „Kontynuuj” i formatowanie czasu.
const fs = require('fs'), path = require('path');
const R = path.join(__dirname, '..');
let bledy = 0;
const ok = (warunek, opis) => { if (!warunek) { bledy++; console.error('✗ ' + opis); } };

const ls = {};
global.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
global.document = { querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } } };
global.window = { addEventListener() {}, scrollTo() {} };
global.location = { hash: '' };
const kod = fs.readdirSync(path.join(R, 'src/app')).filter(f => f.endsWith('.js') && f !== '10-start.js').sort()
  .map(f => fs.readFileSync(path.join(R, 'src/app', f), 'utf8')).join('\n');
const KATALOG = { kursy: [], zapowiedzi: [], bunnyLibrary: null };
const api = new Function('KATALOG', kod + '\nreturn { Postep, Ustawienia, kolejna, czas, rozdzialowSlownie, KURSY, bunnyUrl, POSTEP_SERWER };')(KATALOG);
const { Postep, kolejna, czas } = api;

// Czas
ok(czas(61.9) === '1:01', 'czas() ucina ułamki sekund');
ok(czas(0) === '' && czas(null) === '', 'czas() pusty dla 0');
ok(api.rozdzialowSlownie(1) === '1 rozdział' && api.rozdzialowSlownie(3) === '3 rozdziały' && api.rozdzialowSlownie(8) === '8 rozdziałów', 'odmiana „rozdział”');

// Postęp
Postep.ukoncz('t', 'a'); Postep.ukoncz('t', 'b'); Postep.cofnij('t', 'a');
ok(JSON.stringify(Postep.wczytaj('t').done) === '["b"]', 'cofnij() usuwa tylko wskazaną lekcję');
Postep.pozycja('t', 'v', 61.7);
ok(Postep.wczytaj('t').pos.v === 61, 'pozycja() zapisuje pełne sekundy');
Postep.pozycja('t', 'v', null);
ok(!('v' in Postep.wczytaj('t').pos), 'pozycja(null) czyści miejsce');
ls['hoebm-kursy:stary'] = JSON.stringify({ done: ['x'], last: 'x' }); // zapis sprzed wersji z pos/quiz
ok(Postep.wczytaj('stary').pos && Postep.wczytaj('stary').quiz, 'stary zapis bez pos/quiz się wczytuje');
Postep.quiz('stary', 'q', 3);
ok(Postep.wczytaj('stary').quiz.q === 3 && Postep.wczytaj('stary').done[0] === 'x', 'stary zapis: quiz dopisany, postęp zachowany');
Postep.wyczysc('t');
ok(Postep.wczytaj('t').done.length === 0 && !ls['hoebm-kursy:t'], 'wyczysc() usuwa zapis kursu');

// „Kontynuuj”
const k = { slug: 'k', chapters: [{ lessons: [{ id: '1' }, { id: '2' }] }, { lessons: [{ id: '3' }, { id: '4' }] }] };
api.KURSY.dodaj(k);
const p = (done, last) => ({ done, last, quiz: {}, pos: {} });
ok(kolejna(k, p([], null)).id === '1', 'kolejna(): nowy kurs od pierwszej lekcji');
ok(kolejna(k, p([], '3')).id === '3', 'kolejna(): ostatnio otwarta, nieukończona');
ok(kolejna(k, p(['3'], '3')).id === '4', 'kolejna(): następna po ukończonej');
ok(kolejna(k, p(['3', '4'], '4')).id === '1', 'kolejna(): po końcu kursu wraca do pierwszej nieukończonej');
ok(kolejna(k, p(['1', '2', '3', '4'], '2')) === null, 'kolejna(): null, gdy wszystko ukończone');

// Adres Bunny: wznowienie przez t=, bez pamiętania miejsca po stronie Bunny
KATALOG.bunnyLibrary = '123';
const u = new URL(api.bunnyUrl('abc-def', 75.4));
ok(u.origin === 'https://iframe.mediadelivery.net' && u.pathname === '/embed/123/abc-def', 'bunnyUrl(): biblioteka i film w ścieżce');
ok(u.searchParams.get('t') === '75' && u.searchParams.get('rememberPosition') === 'false' && u.searchParams.get('autoplay') === 'false', 'bunnyUrl(): t, rememberPosition, autoplay');
ok(!new URL(api.bunnyUrl('abc', 0)).searchParams.has('t'), 'bunnyUrl(): bez t, gdy start od początku');
const ut = new URL(api.bunnyUrl('abc', 0, { token: 'tok', expires: 1700000000 })).searchParams;
ok(ut.get('token') === 'tok' && ut.get('expires') === '1700000000', 'bunnyUrl(): token i expires dla płatnych filmów');
ok(!new URL(api.bunnyUrl('abc', 0, {})).searchParams.has('token'), 'bunnyUrl(): bez tokenu, gdy go nie ma');

// Postęp na koncie (09c-postep.js): scalenie z serwerem, haki na Postep bez konta nic nie wysyłają
const PS = api.POSTEP_SERWER;
const sc = PS.polacz({ done: ['a', 'b'], last: 'b', quiz: { q: 2, r: 3 }, pos: { a: 5 } }, { done: ['b', 'c'], quiz: { q: 3, r: 1 } });
ok(JSON.stringify(sc.p.done) === '["a","b","c"]' && sc.p.quiz.q === 3 && sc.p.quiz.r === 3 && sc.p.pos.a === 5 && sc.p.last === 'b', 'polacz(): suma lekcji, najlepszy quiz, reszta bez zmian');
ok(sc.zmiana && JSON.stringify(sc.naSerwer) === '["a"]', 'polacz(): zmiana lokalna i lekcje do dosłania');
ok(!PS.polacz({ done: ['a'], quiz: { q: 2 } }, { done: ['a'], quiz: { q: 1 } }).zmiana, 'polacz(): bez zmiany, gdy serwer nie wie więcej');
const sq = PS.polacz({ done: ['q1', 'q2', 'q3'], quiz: { q1: 3, q2: 2, q3: 1 }, odp: { q1: [[0]], q2: [[1]], q3: [[2]] }, pos: {} }, { done: [], quiz: { q2: 2, q3: 2 } });
ok(JSON.stringify(Object.keys(sq.quizyNaSerwer)) === '["q1"]', 'polacz(): dosyła odpowiedzi tylko z quizów lepszych niż na koncie');
ok(!Object.keys(PS.polacz({ done: [], quiz: { q: 2 }, pos: {} }, { done: [] }).quizyNaSerwer).length, 'polacz(): bez zapisanych odpowiedzi nic nie dosyła');
Postep.quiz('z', 'q', 2, [[0], [1]]); Postep.ukoncz('z', 'q');
Postep.quiz('z', 'q', 1, [[1], [1]]);
ok(JSON.stringify(Postep.wczytaj('z').odp.q) === '[[0],[1]]' && Postep.wczytaj('z').quiz.q === 2 && Postep.wczytaj('z').done[0] === 'q' && !Object.keys(PS.kolejka).length, 'haki: zapis lokalny działa, bez konta nic nie czeka na wysłanie');

if (bledy) { console.error(`\nplayer: ${bledy} błędów`); process.exit(1); }
console.log('✓ player: wszystkie testy przeszły');
