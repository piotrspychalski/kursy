// Odtwarzacz lekcji: spis treści z boku (na telefonie arkusz od dołu), wideo, tekst, quiz, „Dalej”
function spisTresci(k, l) {
  const done = new Set(Postep.wczytaj(k.slug).done);
  const zrob = k.lekcje.filter(x => done.has(x.id)).length;
  // Nagłówek widać tylko w arkuszu na telefonie: uchwyt, licznik, „Zamknij”
  return `<div class="glowa"><span class="uchwyt" aria-hidden="true"></span>
      <b>Spis treści</b><span class="ile" id="spisIle">${zrob}/${k.lekcje.length}</span>
      <button type="button" class="link zamknij" id="spisZamknij">Zamknij</button></div>` +
    k.chapters.map((ch, ci) => rozdzial(k, ch, ci, done, l)).join('');
}

// Materiały do pobrania pod treścią lekcji: pliki z content/<kurs>/pliki/, a w kursie płatnym podpisany adres
// z Workera (f.url: https, a w podglądzie lokalny Worker na http://localhost lub 127.0.0.1; Worker sam wysyła
// Content-Disposition: attachment)
const ADRES_PLIKU = /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$))/i;
// Adres pliku lekcji: podpisany z Workera (kursy zamknięte) albo plik na stronie
const adresPliku = (k, f) => f.url && ADRES_PLIKU.test(f.url) ? f.url : `pliki/${k.slug}/${f.file}`;
function materialy(k, l) {
  if (!l.files || !l.files.length) return '';
  return `<section class="pliki"><h2>Materiały do pobrania</h2><ul>${l.files.map(f => {
    const ext = ((f.file || '').split('.').pop() || '').toUpperCase();
    const href = adresPliku(k, f);
    return `<li><a href="${esc(href)}" download>${esc(f.name)}</a> <span class="typ">${esc(ext)}${f.size ? ` · ${rozmiar(f.size)}` : ''}</span></li>`;
  }).join('')}</ul></section>`;
}

// Obrazek pomniejszony w tekście: klik otwiera go w pełnym rozmiarze (na telefonie można go wtedy powiększać palcami)
function powiekszanieObrazkow(el) {
  $$('.tresc img', el).forEach(img => {
    const sprawdz = () => img.classList.toggle('powieksz', img.naturalWidth > img.clientWidth * 1.15);
    img.complete ? sprawdz() : img.addEventListener('load', sprawdz, { once: true });
    img.addEventListener('click', () => {
      if (!img.classList.contains('powieksz')) return;
      let d = $('#powiekszenie');
      if (!d) {
        d = document.createElement('dialog');
        d.id = 'powiekszenie'; d.className = 'powiekszenie'; d.setAttribute('aria-label', 'Powiększony obrazek');
        d.innerHTML = `<form method="dialog"><button class="zamknij" aria-label="Zamknij powiększenie">✕</button></form><img alt="">`;
        // Klik w tło zamyka; klik w obrazek przełącza „cały na ekranie” ↔ „2× większy, z przewijaniem”
        d.addEventListener('click', e => {
          if (e.target === d) d.close();
          else if (e.target.tagName === 'IMG') e.target.classList.toggle('pelny');
        });
        document.body.appendChild(d);
      }
      const duzy = $('img', d);
      duzy.classList.remove('pelny');
      duzy.src = img.currentSrc || img.src; duzy.alt = img.alt;
      duzy.style.setProperty('--nat', `${img.naturalWidth}px`);
      d.showModal();
      d.scrollTo(0, 0);
    });
  });
}

// Płatna lekcja, której treści przeglądarka jeszcze nie ma (publiczny k/<slug>.js ma tylko tytuł; treść dociąga konto po zakupie)
const zamknieta = (k, l) => !!l.platna && !l.html && !l.quiz && !zrodloWideo(k, l.id);

function lekcja(k, l) {
  document.title = `${l.title} · ${k.title}`;
  document.body.classList.add('tryb-lekcji');
  const zamk = zamknieta(k, l);
  // Zamknięta lekcja nie jest „ostatnią”: „Kontynuuj” na stronie kursu prowadziłby znów do blokady
  const p = zamk ? Postep.wczytaj(k.slug) : Postep.ostatnia(k.slug, l.id);
  pasekGorny(k);
  const ch = k.chapters[l.ci], prev = k.lekcje[l.nr - 1], next = k.lekcje[l.nr + 1];
  const link = x => `#/${k.slug}/${x.id}`;
  const dalej = next
    ? `<a class="btn" href="${link(next)}" data-ukoncz title="Następna lekcja (Shift+N)">Dalej<small>${esc(next.title)}</small></a>`
    : `<a class="btn" href="#/${k.slug}" data-ukoncz>Zakończ kurs<small>wróć do programu</small></a>`;
  app.innerHTML = `<div class="odtw">
    <nav class="spis" id="spis" aria-label="Spis treści kursu">${spisTresci(k, l)}</nav>
    <div class="zaslona" id="zaslona"></div>
    <article class="lekcja${l.type === 'video' ? ' z-wideo' : ''}">
      <p class="kicker"><a href="#/${k.slug}">Rozdział ${l.ci + 1}</a> · ${esc(ch.title)} · lekcja ${l.li + 1} z ${ch.lessons.length}</p>
      <h1>${esc(l.title)}</h1>
      ${zamk ? `<div class="blokada" id="blokada" data-dostep="${esc(dostepKursu(k.slug))}"><p>${dostepKursu(k.slug) === 'logowanie'
        ? '<b>Ta lekcja jest dostępna po zalogowaniu.</b> Kurs jest bezpłatny, wystarczy konto House of EBM. Program kursu i lekcje z podglądem są otwarte bez logowania.'
        : '<b>Ta lekcja jest w pełnej wersji kursu.</b> Program kursu i lekcje z podglądem są otwarte bez logowania.'}</p></div>` : `
      ${l.type === 'video' ? `<div class="wideo" id="wideo"></div><p class="wznow" id="wznow" hidden></p>` : ''}
      ${l.html ? `<div class="tresc">${l.html}</div>` : ''}
      ${materialy(k, l)}
      ${l.quiz ? `<div class="quiz" id="quiz"></div>` : ''}`}
      <div class="koniec"${zamk ? ' hidden' : ''}>
        <label class="ukoncz"><input type="checkbox" id="ukoncz"${p.done.includes(l.id) ? ' checked' : ''}><span class="znak" aria-hidden="true"></span>Lekcja ukończona</label>
        <button type="button" class="link skroty" id="skrotyBtn" aria-haspopup="dialog">Skróty klawiszowe</button>
      </div>
      <nav class="dalej" aria-label="Nawigacja lekcji">
        ${prev ? `<a class="wstecz" href="${link(prev)}" title="Poprzednia lekcja (Shift+P)"><small>← Poprzednia</small>${esc(prev.title)}</a>` : '<span></span>'}
        ${dalej}
      </nav>
    </article>
  </div>
  <div class="dol">
    ${prev ? `<a href="${link(prev)}" aria-label="Poprzednia lekcja">←</a>` : '<span class="nic" aria-hidden="true">←</span>'}
    <button class="spisbtn" id="spisBtn" aria-controls="spis" aria-expanded="false">Spis treści<small>${l.nr + 1}/${k.lekcje.length}</small></button>
    <a href="${next ? link(next) : `#/${k.slug}`}" data-ukoncz aria-label="${next ? 'Następna lekcja' : 'Zakończ kurs'}">${next ? '→' : '✓'}</a>
  </div>`;

  // Linki zewnętrzne w nowej karcie, żeby nie gubić miejsca w kursie
  $$('.tresc a[href^="http"]', app).forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });
  // Link w tekście do pliku z materiałów lekcji (import: dawne pliki z serwera Thinkific): ten sam adres co „Materiały do pobrania”
  $$('a[data-plik]', app).forEach(a => { const f = (l.files || []).find(x => x.file === a.dataset.plik); if (f) a.href = adresPliku(k, f); });
  // Hak dla konta (09b-konto.js): wypełnia blokadę przyciskami „Zaloguj” / „Kup”; po zakupie wystarczy trasa()
  if (zamk && typeof KONTO !== 'undefined' && KONTO.blokada) KONTO.blokada($('#blokada', app), k, l);
  if (l.type === 'video' && !zamk) odtwarzacz = podlaczWideo(k, l, $('#wideo', app), p.pos[l.id]);
  wplecioneWideo(k, app);
  powiekszanieObrazkow(app);
  if (l.quiz) quiz(k, l, $('#quiz', app));
  $('#ukoncz', app).addEventListener('change', e => {
    e.target.checked ? Postep.ukoncz(k.slug, l.id) : Postep.cofnij(k.slug, l.id);
    odswiezZnaki(k, l);
  });
  $('#skrotyBtn', app).addEventListener('click', pokazSkroty);
  // „Dalej” zalicza bieżącą lekcję (tekst i wideo); quiz zalicza się po sprawdzeniu odpowiedzi
  $$('[data-ukoncz]', app).forEach(a => a.addEventListener('click', () => { if (l.type !== 'quiz' && !zamk) Postep.ukoncz(k.slug, l.id); }));
  arkusz();
  pokazBiezaca();
}

// Przewija tylko listę spisu (nie stronę), tak żeby bieżąca lekcja była w górnej części
function pokazBiezaca() {
  const s = $('#spis'), a = s && $('a[aria-current]', s);
  if (!a) return;
  const y = a.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop;
  if (y < s.scrollTop + 40 || y > s.scrollTop + s.clientHeight - 60) s.scrollTop = Math.max(0, y - s.clientHeight / 3);
}

// Po zmianie postępu: kółka w spisie, liczniki rozdziałów, pole „Lekcja ukończona”, pasek u góry
function odswiezZnaki(k, l) {
  const done = new Set(Postep.wczytaj(k.slug).done);
  $$('.spis a[data-id]', app).forEach(a => {
    const ok = done.has(a.dataset.id);
    $('.znak', a).classList.toggle('ok', ok);
    $('.sr', a).textContent = ok ? ' (ukończona)' : '';
  });
  $$('.spis .ile[data-rozdz]', app).forEach(s => { const ch = k.chapters[+s.dataset.rozdz]; s.textContent = `${ch.lessons.filter(x => done.has(x.id)).length}/${ch.lessons.length}`; });
  const ile = $('#spisIle', app);
  if (ile) ile.textContent = `${k.lekcje.filter(x => done.has(x.id)).length}/${k.lekcje.length}`;
  const u = $('#ukoncz', app);
  if (u) u.checked = done.has(l.id);
  pasekGorny(k);
}
