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

const SKROTY = () => [
  ['Shift + N', t('następna lekcja (zalicza bieżącą, jeśli jest tekstowa)', 'next lesson (completes the current one if it is a text lesson)')],
  ['Shift + P', t('poprzednia lekcja', 'previous lesson')],
  ['→ / ←', t('w lekcji z filmem: 5 s do przodu / do tyłu; w pozostałych: następna / poprzednia lekcja', 'in a video lesson: 5 s forward / back; elsewhere: next / previous lesson')],
  ['L / J', t('10 s do przodu / do tyłu', '10 s forward / back')],
  [t('Spacja lub K', 'Space or K'), t('odtwarzanie / pauza', 'play / pause')],
  ['> / <', t('szybciej / wolniej (0,75–2×, zapamiętywane)', 'faster / slower (0.75–2×, remembered)')],
  ['F', t('pełny ekran', 'full screen')],
  ['M', t('wyciszenie', 'mute')],
  ['?', t('ta lista', 'this list')],
];

function pokazSkroty() {
  let d = $('#skroty');
  if (d && d.dataset.jezyk !== JEZYK) { d.remove(); d = null; } // okno z innego kursu (inny język): zbuduj od nowa
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'skroty'; d.className = 'skroty'; d.dataset.jezyk = JEZYK; d.setAttribute('aria-labelledby', 'skrotyTytul');
    d.innerHTML = `<h2 id="skrotyTytul">${t('Skróty klawiszowe', 'Keyboard shortcuts')}</h2>
      <dl>${SKROTY().map(([k, o]) => `<dt>${esc(k)}</dt><dd>${esc(o)}</dd>`).join('')}</dl>
      <p class="wsk">${t('Gdy kursor jest w odtwarzaczu Bunny, działają jego własne skróty.', 'When the cursor is in the Bunny player, its own shortcuts apply.')}</p>
      <form method="dialog"><button class="btn jasny">${t('Zamknij', 'Close')}</button></form>`;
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
