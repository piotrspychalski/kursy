// Telefon: spis treści jako arkusz od dołu (jak w SURGITOME). Klawiatura: skróty jak w odtwarzaczach wideo (YouTube)
// Otwarty arkusz: strona pod spodem się nie przewija, fokus w spisie na bieżącej lekcji; po zamknięciu wraca na przycisk
function arkusz() {
  const btn = $('#spisBtn'), zas = $('#zaslona');
  if (!btn) return;
  const ustaw = (otw, fokus = true) => {
    document.body.classList.toggle('arkusz', otw);
    btn.setAttribute('aria-expanded', otw);
    if (otw) { pokazBiezaca(); const a = $('#spis a[aria-current]'); if (a) a.focus({ preventScroll: true }); }
    else if (fokus && $('#spis').contains(document.activeElement)) btn.focus({ preventScroll: true });
  };
  zamknijArkusz = () => ustaw(false);
  btn.addEventListener('click', () => ustaw(!document.body.classList.contains('arkusz')));
  zas.addEventListener('click', () => ustaw(false));
  $('#spisZamknij').addEventListener('click', () => ustaw(false));
  $$('#spis a').forEach(a => a.addEventListener('click', () => ustaw(false, false)));
}
let zamknijArkusz = () => document.body.classList.remove('arkusz');

const SKROTY = [
  ['Shift + N', 'następna lekcja (zalicza bieżącą, jeśli jest tekstowa)'],
  ['Shift + P', 'poprzednia lekcja'],
  ['→ / ←', 'w lekcji z filmem: 5 s do przodu / do tyłu; w pozostałych: następna / poprzednia lekcja'],
  ['L / J', '10 s do przodu / do tyłu'],
  ['Spacja lub K', 'odtwarzanie / pauza'],
  ['> / <', 'szybciej / wolniej (0,75–2×, zapamiętywane)'],
  ['F', 'pełny ekran'],
  ['M', 'wyciszenie'],
  ['?', 'ta lista'],
];

function pokazSkroty() {
  let d = $('#skroty');
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'skroty'; d.className = 'skroty'; d.setAttribute('aria-labelledby', 'skrotyTytul');
    d.innerHTML = `<h2 id="skrotyTytul">Skróty klawiszowe</h2>
      <dl>${SKROTY.map(([k, o]) => `<dt>${esc(k)}</dt><dd>${esc(o)}</dd>`).join('')}</dl>
      <p class="wsk">Gdy kursor jest w odtwarzaczu Bunny, działają jego własne skróty.</p>
      <form method="dialog"><button class="btn jasny">Zamknij</button></form>`;
    d.addEventListener('click', e => { if (e.target === d) d.close(); }); // klik w tło zamyka
    document.body.appendChild(d);
  }
  if (!d.open) d.showModal();
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.body.classList.contains('arkusz')) { zamknijArkusz(); return; }
  if (!document.body.classList.contains('tryb-lekcji') || e.altKey || e.ctrlKey || e.metaKey) return;
  const el = document.activeElement, t = el && el.tagName;
  if (['INPUT', 'TEXTAREA', 'SELECT', 'VIDEO', 'IFRAME'].includes(t) || (el && el.isContentEditable)) return;
  if ($('dialog[open]')) return; // otwarte okno (skróty, powiększenie, konto, o autorze) ma własną klawiaturę
  const nast = () => { const a = $('.dalej .btn'); if (a) a.click(); };
  const poprz = () => { const a = $('.dalej .wstecz'); if (a) a.click(); };
  const f = odtwarzacz, klucz = e.key;
  let zrobione = true;
  if (e.shiftKey && (klucz === 'N' || klucz === 'n')) nast();
  else if (e.shiftKey && (klucz === 'P' || klucz === 'p')) poprz();
  else if (klucz === '?') pokazSkroty();
  else if (klucz === 'ArrowRight' && !e.shiftKey) f ? f.przesun(5) : nast();
  else if (klucz === 'ArrowLeft' && !e.shiftKey) f ? f.przesun(-5) : poprz();
  else if (!f) zrobione = false;
  else if (klucz === 'l' || klucz === 'L') f.przesun(10);
  else if (klucz === 'j' || klucz === 'J') f.przesun(-10);
  else if ((klucz === ' ' && !['BUTTON', 'A', 'SUMMARY'].includes(t)) || klucz === 'k' || klucz === 'K') f.graj();
  else if (klucz === '>' && f.tempo) f.tempo(1);
  else if (klucz === '<' && f.tempo) f.tempo(-1);
  else if ((klucz === 'f' || klucz === 'F') && f.pelny) f.pelny();
  else if ((klucz === 'm' || klucz === 'M') && f.wycisz) f.wycisz();
  else zrobione = false;
  if (zrobione) e.preventDefault();
});
