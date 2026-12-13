// Telefon: spis treści jako arkusz od dołu (jak w SURGITOME). Klawiatura: ← → poprzednia / następna lekcja, Esc zamyka arkusz
function arkusz() {
  const btn = $('#spisBtn'), zas = $('#zaslona');
  if (!btn) return;
  const ustaw = otw => { document.body.classList.toggle('arkusz', otw); btn.setAttribute('aria-expanded', otw); if (otw) pokazBiezaca(); };
  btn.addEventListener('click', () => ustaw(!document.body.classList.contains('arkusz')));
  zas.addEventListener('click', () => ustaw(false));
  $$('#spis a').forEach(a => a.addEventListener('click', () => ustaw(false)));
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') document.body.classList.remove('arkusz');
  if (!document.body.classList.contains('tryb-lekcji') || e.altKey || e.ctrlKey || e.metaKey) return;
  const t = document.activeElement && document.activeElement.tagName;
  if (['INPUT', 'TEXTAREA', 'VIDEO', 'IFRAME', 'SELECT'].includes(t)) return;
  if (e.key === 'ArrowRight') { const a = $('.dalej .btn'); if (a) a.click(); }
  if (e.key === 'ArrowLeft') { const a = $('.dalej .wstecz'); if (a) a.click(); }
});
