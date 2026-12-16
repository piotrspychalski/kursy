// Katalog kursów (strona główna)
function katalog() {
  document.title = 'Kursy · House of EBM';
  const pozycje = KATALOG.kursy.map(k => {
    const obcy = k.lang && k.lang !== 'pl' ? ` lang="${esc(k.lang)}"` : ''; // tytuł i opis w języku kursu (czytniki ekranu)
    const zrob = Postep.wczytaj(k.slug).done.length;
    return `<li><a href="#/${k.slug}">
      <h3${obcy}>${esc(k.title)}</h3>
      <p${obcy}>${esc(k.summary)}</p>
      <b class="dostep${k.dostep ? ' zamkniety' : ''}">${esc(etykietaDostepu(k.slug))}</b>
      <span class="meta">${rozdzialowSlownie(k.chapters)} · ${lekcjiSlownie(k.lessons)}${k.videoMin ? ` · ${czasSlownie(k.videoMin)} wideo` : ''}${zrob ? ` · ukończone ${Math.min(zrob, k.lessons)}/${k.lessons}` : ''}</span>
    </a></li>`;
  }).join('') + (KATALOG.zewnetrzne || []).map(z => {
    const obca = /^https?:/.test(z.url);
    return `<li><a href="${esc(z.url)}"${obca ? ' target="_blank" rel="noopener"' : ''}>
      <h3>${esc(z.title)}${obca ? ' <span aria-hidden="true">↗</span>' : ''}</h3>
      <p>${esc(z.summary)}</p>
      <b class="dostep">bezpłatny</b>
      <span class="meta">${esc(z.meta || '')}${obca ? ' · otwiera się w nowej karcie' : ''}</span>
    </a></li>`;
  }).join('');
  const zap = KATALOG.zapowiedzi.length ? `<h2>Wkrótce</h2><ul class="zapowiedzi">${KATALOG.zapowiedzi.map(z => `<li>${esc(z.title)}${z.termin ? `: kurs ${esc(z.termin.pl)}` : ''}</li>`).join('')}</ul>` : '';
  app.innerHTML = `<div class="strona">
    <p class="kicker">House of EBM · Science made clear</p>
    <h1>Kursy</h1>
    <p class="lead">Medycyna oparta na faktach, metodologia badań i praca naukowa: krótkie lekcje wideo, teksty i quizy.</p>
    <ul class="katalog">${pozycje}</ul>${zap}</div>`;
}
