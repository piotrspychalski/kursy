// Podstawy: skróty, formatowanie czasu, zapis postępu w przeglądarce (localStorage, bez kont)
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dwa = n => String(n).padStart(2, '0');
const czas = s => { if (!s) return ''; const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}:${dwa(m)}:${dwa(x)}` : `${m}:${dwa(x)}`; };
const czasSlownie = min => min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
const TYP = { video: 'wideo', text: 'tekst', quiz: 'quiz' };
const lekcjiSlownie = n => `${n} ${n === 1 ? 'lekcja' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'lekcje' : 'lekcji'}`;

const Postep = {
  klucz: slug => `hoebm-kursy:${slug}`,
  wczytaj(slug) {
    try { const p = JSON.parse(localStorage.getItem(this.klucz(slug))); if (p && Array.isArray(p.done)) return p; } catch (e) { /* uszkodzony zapis */ }
    return { done: [], last: null, quiz: {} };
  },
  zapisz(slug, p) { try { localStorage.setItem(this.klucz(slug), JSON.stringify(p)); } catch (e) { /* tryb prywatny */ } },
  zmien(slug, f) { const p = this.wczytaj(slug); f(p); this.zapisz(slug, p); return p; },
  ukoncz(slug, id) { return this.zmien(slug, p => { if (!p.done.includes(id)) p.done.push(id); }); },
  ostatnia(slug, id) { return this.zmien(slug, p => { p.last = id; }); },
  quiz(slug, id, wynik) { return this.zmien(slug, p => { p.quiz = p.quiz || {}; p.quiz[id] = Math.max(p.quiz[id] || 0, wynik); }); },
};
