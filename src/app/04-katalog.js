// Katalog kursów (strona główna): grupy tematyczne, filtr tematu i języka.
// Po angielsku (/courses/) ten sam układ z samymi kursami EN, bez filtra języka i bez wzmianek o polskich kursach.
// Wersja angielska (<slug>-en) stoi w kafelku swojego polskiego kursu; po wybraniu jednego języka każda wersja jest osobno.
const GRUPY = [
  { id: 'ebm', przycisk: ['EBM', 'EBM'], tytul: ['EBM i praca naukowa', 'EBM and research'] },
  { id: 'ai', przycisk: ['AI', 'AI'], tytul: ['AI w nauce', 'AI in research'] },
  { id: 'narzedzia', przycisk: ['Atlasy i ryciny', 'Atlases and figures'], tytul: ['Atlasy i ryciny interaktywne', 'Interactive atlases and figures'] },
];
const JEZYKI = [['', 'Wszystkie'], ['pl', 'Polski'], ['en', 'English']];
const filtr = { grupa: '', jezyk: '' }; // zostaje po powrocie z kursu do listy
const wybrane = () => JEZYK === 'en' ? { ...filtr, jezyk: 'en' } : filtr;
const grupaKursu = slug => /^ai-/.test(slug) ? 'ai' : 'ebm';

// [{id, tytul, pozycje: [{kurs, druga?} | {zewn}]}], bez pustych grup
function pozycjeKatalogu({ grupa, jezyk }) {
  const jest = slug => KATALOG.kursy.find(k => k.slug === slug);
  const kursy = KATALOG.kursy.filter(k => jezyk ? (k.lang || 'pl') === jezyk : !/-en$/.test(k.slug) || !jest(k.slug.replace(/-en$/, '')));
  return GRUPY.filter(g => !grupa || g.id === grupa).map(g => ({ ...g, pozycje: g.id === 'narzedzia'
    ? (KATALOG.zewnetrzne || []).map(zewn => ({ zewn })) // wszystkie są po polsku i angielsku
    : kursy.filter(k => grupaKursu(k.slug) === g.id).map(kurs => ({ kurs, druga: jezyk ? undefined : jest(`${kurs.slug}-en`) })),
  })).filter(g => g.pozycje.length);
}

function listaKatalogu() {
  const ukonczone = k => { const n = Postep.wczytaj(k.slug).done.length; return n ? ` · ${t('ukończone', 'completed')} ${Math.min(n, k.lessons)}/${k.lessons}` : ''; };
  const wideo = k => k.videoMin ? ` · ${czasSlownie(k.videoMin)} ${t('wideo', 'of video')}` : '';
  const kafelek = ({ kurs: k, druga: d }) => {
    const obcy = k.lang && k.lang !== JEZYK ? ` lang="${esc(k.lang)}"` : ''; // tytuł i opis w języku kursu (czytniki ekranu)
    return `<li><a href="#/${k.slug}">
      <h3${obcy}>${esc(k.title)}</h3>
      <p${obcy}>${esc(k.summary)}</p>
      <b class="dostep${k.dostep ? ' zamkniety' : ''}">${esc(etykietaDostepu(k.slug))}</b>
      <span class="meta">${rozdzialowSlownie(k.chapters)} · ${lekcjiSlownie(k.lessons)}${wideo(k)}${ukonczone(k)}</span>
    </a>${d ? `<a class="druga" href="#/${d.slug}">Po angielsku: <b lang="en">${esc(d.title)}</b> <span class="meta">${lekcjiSlownie(d.lessons)}${wideo(d)}${ukonczone(d)}</span></a>` : ''}</li>`;
  };
  const zewnetrzny = x => {
    const z = JEZYK === 'en' && x.en ? x.en : x;
    const obca = /^https?:/.test(z.url);
    return `<li><a href="${esc(z.url)}"${obca ? ' target="_blank" rel="noopener"' : ''}>
      <h3>${esc(z.title)}${obca ? ' <span aria-hidden="true">↗</span>' : ''}</h3>
      <p>${esc(z.summary)}</p>
      <b class="dostep">${t('bezpłatny', 'free')}</b>
      <span class="meta">${esc(z.meta || '')}${obca ? t(' · otwiera się w nowej karcie', ' · opens in a new tab') : ''}</span>
    </a></li>`;
  };
  const w = wybrane();
  const grupy = pozycjeKatalogu(w).map(g => `<h2 class="grupa">${esc(t(...g.tytul))}</h2>
    <ul class="katalog">${g.pozycje.map(p => p.zewn ? zewnetrzny(p.zewn) : kafelek(p)).join('')}</ul>`).join('');
  const zap = KATALOG.zapowiedzi.filter(z => (!w.grupa || grupaKursu(z.slug) === w.grupa)
    && (!w.jezyk || (/-en$/.test(z.slug) ? 'en' : 'pl') === w.jezyk));
  $('#katalogLista', app).innerHTML = (grupy || `<p class="pusto">W tym temacie nie ma jeszcze kursów w wybranym języku. <button type="button" class="link" id="wszystkieJezyki">Pokaż wszystkie języki</button></p>`)
    + (zap.length ? `<h2 class="grupa">${t('Wkrótce', 'Coming soon')}</h2><ul class="zapowiedzi">${zap.map(z => `<li>${esc(t(z.title, z.title.replace(/ \(EN\)$/, '')))}${z.termin ? `: ${esc(t(`kurs ${z.termin.pl}`, z.termin.en))}` : ''}</li>`).join('')}</ul>` : '');
  const wsz = $('#wszystkieJezyki', app);
  if (wsz) wsz.addEventListener('click', () => { const b = $('[data-filtr="jezyk"][data-id=""]', app); b.click(); b.focus(); });
}

function katalog() {
  document.title = t('Kursy · House of EBM', 'Courses · House of EBM');
  const tematy = pozycjeKatalogu({ ...wybrane(), grupa: '' }); // przyciski tylko tematów, w których coś jest
  const przyciski = (nazwa, etykieta, opcje) => `<div class="filtr" role="group" aria-label="${etykieta}"><span aria-hidden="true">${etykieta}</span>${opcje.map(([id, tekst]) =>
    `<button type="button" data-filtr="${nazwa}" data-id="${id}" aria-pressed="${filtr[nazwa] === id}"${id === 'en' ? ' lang="en"' : ''}>${tekst}</button>`).join('')}</div>`;
  app.innerHTML = `<div class="strona">
    <p class="kicker">House of EBM · Science made clear</p>
    <h1>${t('Kursy', 'Courses')}</h1>
    <p class="lead">${t('Medycyna oparta na faktach, metodologia badań i praca naukowa: krótkie lekcje wideo, teksty i quizy.', 'Evidence-based medicine, research methods and academic writing: short video lessons, texts and quizzes.')}</p>
    <div class="filtry">${przyciski('grupa', t('Temat', 'Topic'), [['', t('Wszystkie', 'All')], ...(JEZYK === 'en' ? tematy : GRUPY).map(g => [g.id, t(...g.przycisk)])])}${t(przyciski('jezyk', 'Język', JEZYKI), '')}</div>
    <p class="sr" role="status" id="katalogIle"></p>
    <div id="katalogLista"></div></div>`;
  listaKatalogu();
  for (const b of $$('[data-filtr]', app)) b.addEventListener('click', () => {
    filtr[b.dataset.filtr] = b.dataset.id;
    for (const x of $$(`[data-filtr="${b.dataset.filtr}"]`, app)) x.setAttribute('aria-pressed', x === b);
    listaKatalogu();
    $('#katalogIle', app).textContent = `${t('Pozycje na liście', 'Items on the list')}: ${pozycjeKatalogu(wybrane()).reduce((n, g) => n + g.pozycje.length, 0)}`;
  });
}
