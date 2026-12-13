// Odtwarzacz lekcji: spis treści z boku (na telefonie arkusz od dołu), wideo, tekst, quiz, „Dalej”
function spisTresci(k, l) {
  const done = new Set(Postep.wczytaj(k.slug).done);
  return `<span class="uchwyt" aria-hidden="true"></span>` + k.chapters.map((ch, ci) => `<section><h3><b>${ci + 1}</b>${esc(ch.title)}</h3>
    <ol>${ch.lessons.map(x => wierszLekcji(k, x, done.has(x.id), x === l)).join('')}</ol></section>`).join('');
}

function lekcja(k, l) {
  document.title = `${l.title} · ${k.title}`;
  document.body.classList.add('tryb-lekcji');
  Postep.ostatnia(k.slug, l.id);
  pasekGorny(k);
  const ch = k.chapters[l.ci], prev = k.lekcje[l.nr - 1], next = k.lekcje[l.nr + 1];
  const link = x => `#/${k.slug}/${x.id}`;
  const dalej = next
    ? `<a class="btn" href="${link(next)}" data-ukoncz>Dalej<small>${esc(next.title)}</small></a>`
    : `<a class="btn" href="#/${k.slug}" data-ukoncz>Zakończ kurs<small>wróć do programu</small></a>`;
  app.innerHTML = `<div class="odtw">
    <nav class="spis" id="spis" aria-label="Spis treści kursu">${spisTresci(k, l)}</nav>
    <div class="zaslona" id="zaslona"></div>
    <article class="lekcja">
      <p class="kicker"><a href="#/${k.slug}">Rozdział ${l.ci + 1}</a> · ${esc(ch.title)} · lekcja ${l.li + 1} z ${ch.lessons.length}</p>
      <h1>${esc(l.title)}</h1>
      ${l.type === 'video' ? `<div class="wideo">${odtwarzaczWideo(k, l.id)}</div>` : ''}
      ${l.html ? `<div class="tresc">${l.html}</div>` : ''}
      ${l.quiz ? `<div class="quiz" id="quiz"></div>` : ''}
      <nav class="dalej" aria-label="Nawigacja lekcji">
        ${prev ? `<a class="wstecz" href="${link(prev)}"><small>← Poprzednia</small>${esc(prev.title)}</a>` : '<span></span>'}
        ${dalej}
      </nav>
    </article>
  </div>
  <div class="dol">
    <a href="${prev ? link(prev) : '#'}"${prev ? '' : ' aria-disabled="true"'} aria-label="Poprzednia lekcja">←</a>
    <button class="spisbtn" id="spisBtn" aria-controls="spis" aria-expanded="false">Spis treści<small>${l.nr + 1}/${k.lekcje.length}</small></button>
    <a href="${next ? link(next) : `#/${k.slug}`}" data-ukoncz aria-label="${next ? 'Następna lekcja' : 'Zakończ kurs'}">${next ? '→' : '✓'}</a>
  </div>`;

  wplecioneWideo(k, app);
  if (l.quiz) quiz(k, l, $('#quiz'));
  const film = $('.wideo video', app);
  if (film) film.addEventListener('ended', () => { Postep.ukoncz(k.slug, l.id); odswiezZnaki(k, l); });
  // „Dalej” zalicza bieżącą lekcję (tekst i wideo); quiz zalicza się po sprawdzeniu odpowiedzi
  $$('[data-ukoncz]', app).forEach(a => a.addEventListener('click', () => { if (l.type !== 'quiz') Postep.ukoncz(k.slug, l.id); }));
  arkusz();
  window.scrollTo(0, 0);
  pokazBiezaca();
}

// Przewija tylko listę spisu (nie stronę), tak żeby bieżąca lekcja była w górnej części
function pokazBiezaca() {
  const s = $('#spis'), a = s && $('a[aria-current]', s);
  if (!a) return;
  const y = a.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop;
  if (y < s.scrollTop + 40 || y > s.scrollTop + s.clientHeight - 60) s.scrollTop = Math.max(0, y - s.clientHeight / 3);
}

function odswiezZnaki(k, l) {
  const done = new Set(Postep.wczytaj(k.slug).done);
  $$('.spis a', app).forEach(a => { const id = a.getAttribute('href').split('/').pop(); $('.znak', a).classList.toggle('ok', done.has(id)); });
  pasekGorny(k);
}
