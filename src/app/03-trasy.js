// Adresy: #/ = katalog · #/<kurs> = strona kursu · #/<kurs>/<lekcja> = lekcja (np. #/ebm-001/02-03)
const app = $('#app');
let sprzatnij = null;  // zapis miejsca w filmie itp. przed opuszczeniem lekcji
let odtwarzacz = null; // sterowanie filmem bieżącej lekcji (skróty klawiszowe), patrz podlaczWideo

// Części adresu po „#/”; uszkodzone kodowanie (np. urwany link z „%”) zostaje bez zmian zamiast przerywać skrypt
const czesciAdresu = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean)
  .map(s => { try { return decodeURIComponent(s); } catch (e) { return s; } });

// Lista kursów: z kursu angielskiego do /courses/ (same kursy angielskie), z polskiego do katalogu
const listaKursow = () => t('#/', '../courses/');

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
  const [slug, id] = czesciAdresu(), tu = location.hash;
  document.body.classList.remove('arkusz', 'tryb-lekcji');
  ustawJezyk(!slug ? JEZYK_LISTY : /-en$/.test(slug) ? 'en' : 'pl'); // do czasu wczytania kursu (też zapowiedź kursu EN)
  przyciskWstecz(slug, id);
  if (!slug) { pasekGorny(null); katalog(); return pokazStrone(); }
  // Kurs wczytany po przejściu pod inny adres już nie jest potrzebny: nie może zastąpić nowszej strony
  KURSY.wez(slug).then(k => {
    if (location.hash !== tu) return;
    ustawJezyk(k.lang);
    const l = id && k.lekcje.find(x => x.id === id);
    przyciskWstecz(slug, l); // nieznana lekcja otwiera stronę kursu, więc „wstecz” prowadzi do listy
    l ? lekcja(k, l) : stronaKursu(k);
    pokazStrone();
  }, () => { if (location.hash !== tu) return; przyciskWstecz(slug); pasekGorny(null); brakKursu(slug); pokazStrone(); });
}

// Przycisk „wstecz” w pasku: z lekcji do strony kursu, ze strony kursu do listy kursów
function przyciskWstecz(slug, zLekcji) {
  const w = $('#topWstecz');
  w.hidden = !slug;
  if (!slug) return;
  const tekst = zLekcji ? t('Kurs', 'Course') : t('Wszystkie kursy', 'All courses');
  w.href = zLekcji ? `#/${encodeURIComponent(slug)}` : listaKursow();
  w.title = zLekcji ? t('Wróć do strony kursu', 'Back to the course page') : t('Wróć do listy kursów', 'Back to all courses');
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
  const szukaj = lista => lista.find(x => x.slug === slug);
  const kurs = szukaj(KATALOG.kursy), z = szukaj(KATALOG.zapowiedzi); // kurs z katalogu: plik się nie wczytał (np. brak sieci)
  document.title = t('Kursy · House of EBM', 'Courses · House of EBM');
  app.innerHTML = `<div class="strona"><p class="kicker">${t('Kursy House of EBM', 'House of EBM courses')}</p>
    <h1>${kurs || z ? esc((kurs || z).title) : t('Nie ma takiego kursu', 'Course not found')}</h1>
    <p class="lead">${kurs ? t('Nie udało się wczytać kursu. Sprawdź połączenie z internetem i spróbuj ponownie.', 'The course could not be loaded. Check your internet connection and try again.')
      : z ? t(`Ten kurs jest w przygotowaniu. Będzie dostępny ${z.termin ? esc(z.termin.pl) : 'wkrótce'}.`, `This course is in preparation. It will be available ${z.termin ? esc(z.termin.en) : 'soon'}.`) : t('Sprawdź adres albo wróć do listy kursów.', 'Check the address or go back to the list of courses.')}</p>
    ${kurs ? `<button type="button" class="btn" id="ponow">${t('Spróbuj ponownie', 'Try again')}</button> ` : ''}<a class="btn jasny" href="${listaKursow()}">${t('Wszystkie kursy', 'All courses')}</a></div>`;
  if (kurs) $('#ponow', app).addEventListener('click', trasa);
}

window.addEventListener('hashchange', trasa);
// PL/EN we wspólnym pasku (src/publiczne/pasek.js): w kursie przejście do jego drugiej wersji językowej, jeśli jest.
// Bez niej pasek otwiera stronę z <link hreflang>: /kursy/ po polsku, /courses/ po angielsku.
// Adres (#/…) tego samego kursu w drugim języku albo null
function wDrugimJezyku(l) {
  const [slug, id] = czesciAdresu(), wKatalogu = s => KATALOG.kursy.find(k => k.slug === s);
  const druga = slug && wKatalogu(l === 'en' ? `${slug.replace(/-en$/, '')}-en` : slug.replace(/-en$/, ''));
  if (!druga || druga.slug === slug) return null;
  // Ta sama lekcja tylko przy równej liczbie lekcji (EBM 101, 201): w EBM 001 numery w PL i EN się rozjeżdżają
  const teSame = id && (wKatalogu(slug) || {}).lessons === druga.lessons;
  return `#/${druga.slug}${teSame ? `/${id}` : ''}`;
}
document.addEventListener('pasek:jezyk', e => {
  const cel = wDrugimJezyku(e.detail);
  if (!cel) return;
  e.preventDefault();
  location.hash = cel;
});
// Wejście z przeglądarki w innym języku niż polski (src/jezyk.js): lista kursów → /courses/, polski kurs → jego wersja
// angielska, jeśli jest. Kto jest zalogowany albo zaczął już polski kurs, zostaje w nim. true = otwiera się inna strona.
// OD_RAZU_EN liczone tu, na starcie: KONTO usuwa z adresu ?zaloguj= i ?kupiono= przed pierwszą trasą.
const OD_RAZU_EN = JEZYK_LISTY === 'pl' && wolnaAngielska();
function startPoAngielsku() {
  if (!OD_RAZU_EN) return false;
  const [slug] = czesciAdresu();
  if (!slug) {
    if (zTejDomeny()) return false;
    location.replace('../courses/' + location.search);
    return true;
  }
  const p = Postep.wczytaj(slug), cel = wDrugimJezyku('en');
  let konto = null;
  try { konto = localStorage.getItem('hoebm-kursy:konto'); } catch (e) { /* tryb prywatny */ }
  if (cel && !konto && !p.last && !p.done.length) history.replaceState(null, '', location.pathname + location.search + cel);
  return false;
}
