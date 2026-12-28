// Testy logiki odtwarzacza bez przeglądarki: node tests/player.js (bez zależności, nie buduje dist/)
// Postęp (ukończenie, cofnięcie, miejsce w filmie), „Kontynuuj”, formatowanie czasu i cen, adresy.
const fs = require('fs'), path = require('path');
const R = path.join(__dirname, '..');
let bledy = 0;
const ok = (warunek, opis) => { if (!warunek) { bledy++; console.error('✗ ' + opis); } };

const ls = {};
global.localStorage = { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: k => { delete ls[k]; } };
global.document = { querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, documentElement: {}, body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } } };
global.window = { addEventListener() {}, scrollTo() {} };
global.location = { hash: '' };
const kod = fs.readFileSync(path.join(R, 'src/jezyk.js'), 'utf8') + fs.readdirSync(path.join(R, 'src/app')).filter(f => f.endsWith('.js') && f !== '10-start.js').sort()
  .map(f => fs.readFileSync(path.join(R, 'src/app', f), 'utf8')).join('\n');
const KATALOG = { kursy: [], zapowiedzi: [], bunnyLibrary: null };
const api = new Function('KATALOG', kod + '\nreturn { Postep, Ustawienia, kolejna, czas, rozdzialowSlownie, KURSY, powiekszanieObrazkow, ramkiKopiowania, bunnyUrl, POSTEP_SERWER, kwota, rozmiar, ustawJezyk, czesciAdresu, wSprzedazy, etykietaDostepu };')(KATALOG);
const { Postep, kolejna, czas } = api;

// Czas
ok(czas(61.9) === '1:01', 'czas() ucina ułamki sekund');
ok(czas(0) === '' && czas(null) === '', 'czas() pusty dla 0');
ok(api.rozdzialowSlownie(1) === '1 rozdział' && api.rozdzialowSlownie(3) === '3 rozdziały' && api.rozdzialowSlownie(8) === '8 rozdziałów', 'odmiana „rozdział”');

// Ceny i rozmiary w języku kursu
ok(api.kwota(9900, 'pln') === '99 zł' && api.kwota(9950) === '99,50 zł' && api.rozmiar(1572864) === '1,5 MB', 'kwota(), rozmiar(): po polsku');
api.ustawJezyk('en');
ok(api.kwota(9900, 'pln') === 'PLN 99' && api.kwota(9950) === 'PLN 99.50' && api.rozmiar(1572864) === '1.5 MB', 'kwota(), rozmiar(): po angielsku');
ok(api.kwota(2900, 'eur') === '€29' && api.kwota(1250, 'EUR') === '€12.50', 'kwota(): euro po angielsku („€29”)');
api.ustawJezyk('pl');

// Adres: uszkodzone kodowanie nie przerywa skryptu
location.hash = '#/ebm-001/%zz';
ok(JSON.stringify(api.czesciAdresu()) === '["ebm-001","%zz"]', 'czesciAdresu(): urwany „%” bez wyjątku');
location.hash = '';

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
// Wyniki quizów liczy tylko POST /api/quiz (limit prób): scalenie nie dosyła odpowiedzi, haki nie kolejkują quizów
ok(!('quizyNaSerwer' in PS.polacz({ done: ['q1'], quiz: { q1: 3 }, odp: { q1: [[0]] }, pos: {} }, { done: [], quiz: {} })), 'polacz(): bez dosyłania odpowiedzi quizów');
Postep.quiz('z', 'q', 2); Postep.ukoncz('z', 'q');
Postep.quiz('z', 'q', 1);
ok(Postep.wczytaj('z').quiz.q === 2 && !Postep.wczytaj('z').odp && Postep.wczytaj('z').done[0] === 'q' && !Object.keys(PS.kolejka).length, 'haki: zapis lokalny działa, bez konta nic nie czeka na wysłanie');

// Blokada certyfikatu przy Abonamencie z kodem (Regulamin § 7 ust. 3 lit. g): teksty ramki
const DZ = 86400, T0 = Date.UTC(2027, 1, 1, 11) / 1000, bl = (o, teraz = T0) => PS.tekstBlokady({ od: T0 + 56 * DZ, czekaNaOplate: true, ...o }, teraz);
ok(/^Certyfikat odbierzesz od 29 marca 2027.*, po opłacie za drugi miesiąc Abonamentu\. Twój postęp jest zapisany\.$/.test(bl({})), 'blokada: data i opłata');
ok(/^Certyfikat odbierzesz od 29 marca 2027 o \d\d:\d\d\. Twój/.test(bl({ czekaNaOplate: false })), 'blokada: po opłacie sama data');
ok(bl({}, T0 + 57 * DZ) === 'Certyfikat odbierzesz po opłacie za drugi miesiąc Abonamentu. Twój postęp jest zapisany.', 'blokada: po terminie sama opłata');
ok(bl({ czekaNaOplate: false, koniec: T0 + 60 * DZ }).includes('Ostatni dzień odbioru: 2 kwietnia 2027'), 'blokada: anulowany abonament podaje ostatni dzień');
ok([{ koniec: T0 + 28 * DZ }, { koniec: T0 + 50 * DZ, czekaNaOplate: false }].every(o => /zanim spełnisz warunki/.test(bl(o)) && !/odbierzesz/.test(bl(o))), 'blokada: abonament kończy się za wcześnie, bez obietnicy daty');
ok(/Spróbuj później/.test(PS.tekstBlokady({ nieznana: true })), 'blokada: brak danych');
api.ustawJezyk('en');
ok(/^You can claim your Certificate from 29 March 2027.*, after the payment for the second month of the Subscription\. Your progress is saved\.$/.test(bl({})), 'blokada: po angielsku');
api.ustawJezyk('pl');

// Powiększanie obrazków z klawiatury: przyciskiem jest tylko obrazek pomniejszony w tekście i bez linku
const obrazek = (naturalWidth, wLinku = false) => {
  const a = {}, h = {}, kl = new Set();
  return { a, h, klik: 0, alt: 'Schemat', complete: true, naturalWidth, clientWidth: 500, click() { this.klik++; },
    classList: { toggle: (n, w) => { w ? kl.add(n) : kl.delete(n); return w; }, contains: n => kl.has(n) }, closest: () => wLinku ? {} : null,
    setAttribute: (n, v) => { a[n] = v; }, getAttribute: n => a[n] ?? null, addEventListener: (n, f) => { h[n] = f; } };
};
const klawisz = (img, key, repeat = false) => { const e = { key, repeat, stop: false, preventDefault() { this.stop = true; } }; img.h.keydown(e); return e.stop; };
const [duzy, maly, zLinkiem] = [obrazek(1000), obrazek(500), obrazek(1000, true)];
const lekcjaZObrazkami = { querySelectorAll: () => [duzy, maly, zLinkiem] };
api.powiekszanieObrazkow(lekcjaZObrazkami);
ok(duzy.tabIndex === 0 && duzy.a.role === 'button' && duzy.a['aria-label'] === 'Powiększ obrazek: Schemat', 'powiększanie: duży obrazek dostępny z Tab');
ok(klawisz(duzy, 'Enter') && klawisz(duzy, ' ') && duzy.klik === 2, 'powiększanie: Enter i spacja otwierają');
ok(!klawisz(duzy, 'Tab') && !klawisz(duzy, 'Enter', true) && duzy.klik === 2, 'powiększanie: inne klawisze i przytrzymanie bez skutku');
ok([maly, zLinkiem].every(o => o.tabIndex === undefined && !o.a.role && !klawisz(o, 'Enter') && !o.klik), 'powiększanie: mały obrazek i obrazek w linku bez zmian');
api.ustawJezyk('en');
api.powiekszanieObrazkow(lekcjaZObrazkami);
ok(duzy.a['aria-label'] === 'Enlarge image: Schemat', 'powiększanie: opis po angielsku');
api.ustawJezyk('pl');

// Oferta zakupu tylko przy kursie z ceną; wersja EN liczy się jak kurs bazowy (AI 101 przed startem sprzedaży: bez ceny)
Object.assign(KATALOG, { produkty: { 'ebm-101': { cena: 9900 } }, wersje: { 'ebm-101-en': 'ebm-101', 'ai-101-en': 'ai-101' } });
ok(api.wSprzedazy('ebm-101') && api.wSprzedazy('ebm-101-en'), 'sprzedaż: kurs z ceną i jego wersja EN mają ofertę');
ok(!api.wSprzedazy('ai-101') && !api.wSprzedazy('ai-101-en'), 'sprzedaż: płatny kurs bez ceny i jego wersja EN nie mają oferty');
const kursyPrzed = KATALOG.kursy;
KATALOG.kursy = [{ slug: 'ebm-101', dostep: 'platny' }, { slug: 'ai-101', dostep: 'platny' }];
ok(api.etykietaDostepu('ai-101') === 'w przygotowaniu' && /^99\s*zł$/.test(api.etykietaDostepu('ebm-101')), 'etykieta: kurs bez ceny „w przygotowaniu”, kurs z ceną pokazuje cenę');
KATALOG.kursy = kursyPrzed;
delete KATALOG.produkty; delete KATALOG.wersje;

// Ramka „Kopiuj”: przycisk przed tekstem, do schowka trafia sam tekst
const testRamek = async () => {
  const wezel = () => ({ h: {}, dzieci: [], setAttribute() {}, append(...x) { this.dzieci.push(...x); }, addEventListener(n, f) { this.h[n] = f; } });
  let ramka = null, schowek = null;
  const pre = { textContent: '\nA < B\n- punkt\n', replaceWith(r) { ramka = r; } };
  const stary = document.createElement, staryNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  document.createElement = wezel;
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async x => { schowek = x; } } }, configurable: true });
  api.ramkiKopiowania({ querySelectorAll: () => [pre] });
  const [b, stan, tekst] = ramka.dzieci;
  ok(b.textContent === 'Kopiuj' && tekst === pre, 'ramka: przycisk i tekst w środku');
  const st = globalThis.setTimeout;
  globalThis.setTimeout = () => 0;
  await b.h.click();
  globalThis.setTimeout = st;
  document.createElement = stary;
  if (staryNav) Object.defineProperty(globalThis, 'navigator', staryNav); else delete globalThis.navigator;
  ok(schowek === 'A < B\n- punkt' && b.textContent === 'Skopiowano' && stan.textContent === 'Skopiowano', 'ramka: kopiuje tekst z podziałem na wiersze i to potwierdza');
};
testRamek().catch(e => ok(false, `ramka: ${e.message}`)).then(() => {
if (bledy) { console.error(`\nplayer: ${bledy} błędów`); process.exit(1); }
console.log('✓ player: wszystkie testy przeszły');
});
