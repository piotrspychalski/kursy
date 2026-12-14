// Stopka: przycisk „O autorze” otwiera okno z krótkim bio i informacją o użyciu narzędzi LLM (jedno miejsce na tę informację)
(() => {
  const b = $('#autorBtn'), d = $('#autor');
  if (!b || !d) return;
  b.addEventListener('click', () => { if (!d.open) d.showModal(); });
  d.addEventListener('click', e => { // klik w tło (poza ramką okna) zamyka
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
  });
  d.addEventListener('close', () => b.focus());
})();
