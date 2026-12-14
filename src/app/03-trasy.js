// Adresy: #/ = katalog · #/<kurs> = strona kursu · #/<kurs>/<lekcja> = lekcja (np. #/ebm-001/02-03)
const app = $('#app');
let sprzatnij = null;  // zapis miejsca w filmie itp. przed opuszczeniem lekcji
let odtwarzacz = null; // sterowanie filmem bieżącej lekcji (skróty klawiszowe), patrz podlaczWideo

function pasekGorny(k) {
  const a = $('#topKurs'), p = $('#topPostep');
  a.hidden = p.hidden = !k;
  if (!k) return;
  a.textContent = k.title; a.href = `#/${k.slug}`;
  const zrobione = Postep.wczytaj(k.slug).done.filter(id => k.lekcje.some(l => l.id === id)).length;
  $('#topLicz').textContent = `${zrobione}/${k.lekcje.length}`;
  $('#topBar').style.width = `${Math.round(100 * zrobione / k.lekcje.length)}%`;
  p.title = `Ukończone lekcje: ${zrobione} z ${k.lekcje.length}`;
}

function trasa() {
  if (sprzatnij) { sprzatnij(); sprzatnij = null; }
  odtwarzacz = null;
  const czesci = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [slug, id] = czesci;
  document.body.classList.remove('arkusz', 'tryb-lekcji');
  przyciskWstecz(slug, id);
  if (!slug) { pasekGorny(null); katalog(); return pokazStrone(); }
  KURSY.wez(slug).then(k => {
    if (!id) stronaKursu(k);
    else { const l = k.lekcje.find(x => x.id === id); l ? lekcja(k, l) : stronaKursu(k); }
    pokazStrone();
  }, () => { pasekGorny(null); brakKursu(slug); pokazStrone(); });
}

// Przycisk „wstecz” w pasku: z lekcji do strony kursu, ze strony kursu do listy kursów
function przyciskWstecz(slug, id) {
  const w = $('#topWstecz');
  w.hidden = !slug;
  if (!slug) return;
  const tekst = id ? 'Kurs' : 'Wszystkie kursy';
  w.href = id ? `#/${encodeURIComponent(slug)}` : '#/';
  w.title = id ? 'Wróć do strony kursu' : 'Wróć do listy kursów';
  w.setAttribute('aria-label', w.title);
  $('.wstecz-tekst', w).textContent = tekst;
}

// Nowa strona: na górę, a fokus na tytuł (czytnik ekranu ogłasza nową stronę, Tab zaczyna od treści)
let pierwszaStrona = true;
function pokazStrone() {
  window.scrollTo(0, 0);
  const h = $('h1', app);
  if (h && !pierwszaStrona) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
  pierwszaStrona = false;
}

function brakKursu(slug) {
  const z = KATALOG.zapowiedzi.find(x => x.slug === slug);
  document.title = 'Kursy · House of EBM';
  app.innerHTML = `<div class="strona"><p class="kicker">Kursy House of EBM</p>
    <h1>${z ? esc(z.title) : 'Nie ma takiego kursu'}</h1>
    <p class="lead">${z ? 'Ten kurs przenosimy na nową stronę. Będzie dostępny wkrótce.' : 'Sprawdź adres albo wróć do listy kursów.'}</p>
    <a class="btn jasny" href="#/">Wszystkie kursy</a></div>`;
}

window.addEventListener('hashchange', trasa);
