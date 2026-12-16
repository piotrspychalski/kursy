// Stopka: przycisk „O autorze” otwiera okno z krótkim bio i informacją o użyciu narzędzi LLM (jedno miejsce na tę informację)
(() => {
  const b = $('#autorBtn'), d = $('#autor');
  if (!b || !d) return;
  b.addEventListener('click', () => { b.focus(); d.showModal(); }); // po zamknięciu okna przeglądarka sama oddaje fokus przyciskowi (Safari nie ustawia go przy kliknięciu)
  d.addEventListener('click', e => { // klik w tło (poza ramką okna) zamyka
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
  });
})();

// Stałe napisy z shell.html (pasek, stopka, okno „O autorze”) w języku kursu: wersja angielska w data-en (treść)
// i data-en-title / data-en-alt / data-en-aria-label / data-en-href (atrybuty); polska zapamiętana przy pierwszej zmianie
(() => {
  if (typeof document.querySelectorAll !== 'function') return;
  const ATR = ['title', 'alt', 'aria-label', 'href'];
  function przelacz() {
    const en = JEZYK === 'en';
    document.querySelectorAll('[data-en]').forEach(el => {
      if (el.dataset.pl == null) el.dataset.pl = el.innerHTML;
      el.innerHTML = en ? el.dataset.en : el.dataset.pl;
    });
    for (const a of ATR) document.querySelectorAll(`[data-en-${a}]`).forEach(el => {
      const pl = `data-pl-${a}`;
      if (!el.hasAttribute(pl)) el.setAttribute(pl, el.getAttribute(a) || '');
      el.setAttribute(a, en ? el.getAttribute(`data-en-${a}`) : el.getAttribute(pl));
    });
  }
  if (JEZYK !== 'pl') przelacz();
  document.addEventListener('hoebm-jezyk', przelacz);
})();
