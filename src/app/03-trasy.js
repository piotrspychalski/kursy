// Adresy: #/ = katalog · #/<kurs> = strona kursu · #/<kurs>/<lekcja> = lekcja (np. #/ebm-001/02-03)
const app = $('#app');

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
  const czesci = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const [slug, id] = czesci;
  document.body.classList.remove('arkusz', 'tryb-lekcji');
  if (!slug) { pasekGorny(null); return katalog(); }
  KURSY.wez(slug).then(k => {
    if (!id) return stronaKursu(k);
    const l = k.lekcje.find(x => x.id === id);
    l ? lekcja(k, l) : stronaKursu(k);
  }).catch(() => { pasekGorny(null); brakKursu(slug); });
}

function brakKursu(slug) {
  const z = KATALOG.zapowiedzi.find(x => x.slug === slug);
  document.title = 'Kursy · House of EBM';
  app.innerHTML = `<div class="strona"><p class="kicker">Kursy House of EBM</p>
    <h1>${z ? esc(z.title) : 'Nie ma takiego kursu'}</h1>
    <p class="lead">${z ? 'Ten kurs przenosimy na nową stronę. Będzie dostępny wkrótce.' : 'Sprawdź adres albo wróć do listy kursów.'}</p>
    <a class="btn jasny" href="#/">Wszystkie kursy</a></div>`;
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', trasa);
