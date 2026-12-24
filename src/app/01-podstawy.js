// Podstawy: skróty, formatowanie czasu, zapis postępu w przeglądarce (localStorage, bez kont)
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dwa = n => String(n).padStart(2, '0');
const czas = s => { s = Math.floor(s || 0); if (!s) return ''; const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}:${dwa(m)}:${dwa(x)}` : `${m}:${dwa(x)}`; };
const czasSlownie = min => min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
// Język interfejsu: kurs z "lang": "en" (course.json) dostaje angielskie napisy odtwarzacza. t('po polsku', 'in English').
let JEZYK = 'pl';
// Język listy kursów: /kursy/ po polsku, /courses/ (ta sama strona z <html lang="en">, patrz build.js) po angielsku
const JEZYK_LISTY = (document.documentElement || {}).lang === 'en' ? 'en' : 'pl';
const t = (pl, en) => (JEZYK === 'en' && en != null ? en : pl);
function ustawJezyk(lang) {
  const nowy = lang === 'en' ? 'en' : 'pl', zmiana = nowy !== JEZYK;
  JEZYK = nowy; document.documentElement.lang = JEZYK;
  // Elementy zbudowane raz (np. przycisk uwag w pasku) odświeżają napisy na to zdarzenie
  if (zmiana && typeof document.dispatchEvent === 'function' && typeof Event === 'function') document.dispatchEvent(new Event('hoebm-jezyk'));
}
const TYP = { video: ['wideo', 'video'], text: ['tekst', 'text'], quiz: ['quiz', 'quiz'] };
const typLekcji = typ => (TYP[typ] ? t(...TYP[typ]) : typ);
// Dostęp do kursu z katalogu (build.js ← worker/produkty.json): '' otwarty, 'logowanie' bezpłatny po zalogowaniu, 'platny' po zakupie
const dostepKursu = slug => (KATALOG.kursy.find(k => k.slug === slug) || {}).dostep || '';
// Cena: „99 zł”, w kursie angielskim „PLN 99” (jak w ramce zakupu, w kasie i w Terms); w euro „€29” (ceny-euro.md)
const kwota = (gr, waluta) => {
  const n = (gr / 100).toLocaleString(t('pl-PL', 'en-GB'), { minimumFractionDigits: gr % 100 ? 2 : 0, maximumFractionDigits: 2 }), w = String(waluta || 'pln').toUpperCase();
  if (w === 'EUR') return t(`${n} €`, `€${n}`);
  return t(`${n} ${w === 'PLN' ? 'zł' : w}`, `${w} ${n}`);
};
// Wersja językowa kursu (np. ebm-201-en) to ten sam produkt co kurs bazowy (ebm-201): ta sama cena i ten sam zakup
const kursBazowy = slug => (KATALOG.wersje || {})[slug] || slug;
// Płatny kurs bez ceny w produkty.json („bezSprzedazy”): bez oferty zakupu, dostęp tylko z Pakietu, Abonamentu albo od admina
const wSprzedazy = slug => !!(KATALOG.produkty || {})[kursBazowy(slug)];
function etykietaDostepu(slug) {
  const d = dostepKursu(slug), p = (KATALOG.produkty || {})[kursBazowy(slug)], eur = KATALOG.cenyEUR && JEZYK === 'en' && p && p.cena_eur;
  return d === 'logowanie' ? t('bezpłatny po zalogowaniu', 'free with an account') : d === 'platny' ? (p && p.cena ? (eur ? kwota(p.cena_eur, 'eur') : kwota(p.cena, p.waluta)) : t('w przygotowaniu', 'in preparation')) : t('bezpłatny', 'free');
}
const rozmiar = b => b >= 1048576 ? `${(b / 1048576).toFixed(1).replace('.', t(',', '.'))} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
const lekcjiSlownie = n => JEZYK === 'en' ? `${n} lesson${n === 1 ? '' : 's'}` : `${n} ${n === 1 ? 'lekcja' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'lekcje' : 'lekcji'}`;
const rozdzialowSlownie = n => JEZYK === 'en' ? `${n} chapter${n === 1 ? '' : 's'}` : `${n} ${n === 1 ? 'rozdział' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'rozdziały' : 'rozdziałów'}`;

// Zapis kursu: { done: [id…], last: id, quiz: {id: najlepszy wynik}, pos: {id: sekunda filmu} }
const Postep = {
  klucz: slug => `hoebm-kursy:${slug}`,
  wczytaj(slug) {
    try {
      const p = JSON.parse(localStorage.getItem(this.klucz(slug)));
      if (p && Array.isArray(p.done)) return { last: null, ...p, quiz: p.quiz || {}, pos: p.pos || {} };
    } catch (e) { /* uszkodzony zapis */ }
    return { done: [], last: null, quiz: {}, pos: {} };
  },
  zapisz(slug, p) { try { localStorage.setItem(this.klucz(slug), JSON.stringify(p)); } catch (e) { /* tryb prywatny */ } },
  zmien(slug, f) { const p = this.wczytaj(slug); f(p); this.zapisz(slug, p); return p; },
  ukoncz(slug, id) { return this.zmien(slug, p => { if (!p.done.includes(id)) p.done.push(id); }); },
  cofnij(slug, id) { return this.zmien(slug, p => { p.done = p.done.filter(x => x !== id); }); },
  ostatnia(slug, id) { return this.zmien(slug, p => { p.last = id; }); },
  quiz(slug, id, wynik) { return this.zmien(slug, p => { p.quiz[id] = Math.max(p.quiz[id] || 0, wynik); }); },
  // Miejsce w filmie (pełne sekundy); null czyści
  pozycja(slug, id, s) { return this.zmien(slug, p => { if (s == null) delete p.pos[id]; else p.pos[id] = Math.floor(s); }); },
};

// Ustawienia wspólne dla wszystkich kursów (np. tempo odtwarzania)
const Ustawienia = {
  klucz: 'hoebm-kursy:ustawienia',
  wczytaj() { try { return JSON.parse(localStorage.getItem(this.klucz)) || {}; } catch (e) { return {}; } },
  ustaw(k, v) { const u = this.wczytaj(); u[k] = v; try { localStorage.setItem(this.klucz, JSON.stringify(u)); } catch (e) { /* tryb prywatny */ } },
};

// Gdzie kontynuować: pierwsza nieukończona lekcja po ostatnio otwartej, potem od początku; null, gdy wszystko ukończone
function kolejna(k, p) {
  const done = new Set(p.done), ost = k.lekcje.find(l => l.id === p.last);
  const od = ost ? ost.nr : 0;
  return k.lekcje.slice(od).find(l => !done.has(l.id)) || k.lekcje.find(l => !done.has(l.id)) || null;
}
