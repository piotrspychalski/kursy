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
  p.title = t(`Ukończone lekcje: ${zrobione} z ${k.lekcje.length}`, `Completed lessons: ${zrobione} of ${k.lekcje.length}`);
}

function trasa() {
  if (sprzatnij) { sprzatnij(); sprzatnij = null; }
  odtwarzacz = null;
  const czesci = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [slug, id] = czesci;
  document.body.classList.remove('arkusz', 'tryb-lekcji');
  ustawJezyk(slug && /-en$/.test(slug) ? 'en' : 'pl'); // do czasu wczytania kursu (też zapowiedź kursu EN)
  przyciskWstecz(slug, id);
  if (!slug) { pasekGorny(null); katalog(); return pokazStrone(); }
  KURSY.wez(slug).then(k => {
    ustawJezyk(k.lang);
    przyciskWstecz(slug, id);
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
  const tekst = id ? t('Kurs', 'Course') : t('Wszystkie kursy', 'All courses');
  w.href = id ? `#/${encodeURIComponent(slug)}` : '#/';
  w.title = id ? t('Wróć do strony kursu', 'Back to the course page') : t('Wróć do listy kursów', 'Back to all courses');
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
  document.title = t('Kursy · House of EBM', 'Courses · House of EBM');
  app.innerHTML = `<div class="strona"><p class="kicker">${t('Kursy House of EBM', 'House of EBM courses')}</p>
    <h1>${z ? esc(z.title) : t('Nie ma takiego kursu', 'Course not found')}</h1>
    <p class="lead">${z ? t('Ten kurs przenosimy na nową stronę. Będzie dostępny wkrótce.', 'This course is moving to the new site. It will be available soon.') : t('Sprawdź adres albo wróć do listy kursów.', 'Check the address or go back to the list of courses.')}</p>
    <a class="btn jasny" href="#/">${t('Wszystkie kursy', 'All courses')}</a></div>`;
}

window.addEventListener('hashchange', trasa);
// PL/EN we wspólnym pasku (src/publiczne/pasek.js): w kursie przejście do jego drugiej wersji językowej, jeśli jest.
// Bez niej pasek otwiera stronę z <link hreflang>: /kursy/ po polsku, /courses/ po angielsku.
document.addEventListener('pasek:jezyk', e => {
  const slug = decodeURIComponent(location.hash.replace(/^#\/?/, '').split('/')[0]);
  const druga = slug && (e.detail === 'en' ? `${slug}-en` : slug.replace(/-en$/, ''));
  if (druga && druga !== slug && KATALOG.kursy.some(k => k.slug === druga)) { e.preventDefault(); location.hash = `#/${druga}`; }
});
