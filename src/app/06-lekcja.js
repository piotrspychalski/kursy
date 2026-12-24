// Odtwarzacz lekcji: spis treści z boku (na telefonie arkusz od dołu), wideo, tekst, quiz, „Dalej”
function spisTresci(k, l) {
  const done = new Set(Postep.wczytaj(k.slug).done);
  const zrob = k.lekcje.filter(x => done.has(x.id)).length;
  // Nagłówek widać tylko w arkuszu na telefonie: uchwyt, licznik, „Zamknij”
  return `<div class="glowa"><span class="uchwyt" aria-hidden="true"></span>
      <b>${t('Spis treści', 'Contents')}</b><span class="ile" id="spisIle">${zrob}/${k.lekcje.length}</span>
      <button type="button" class="link zamknij" id="spisZamknij">${t('Zamknij', 'Close')}</button></div>` +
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
  return `<section class="pliki"><h2>${t('Materiały do pobrania', 'Downloads')}</h2><ul>${l.files.map(f => {
    const ext = ((f.file || '').split('.').pop() || '').toUpperCase();
    const href = adresPliku(k, f);
    return `<li><a href="${esc(href)}" download>${esc(f.name)}</a> <span class="typ">${esc(ext)}${f.size ? ` · ${rozmiar(f.size)}` : ''}</span></li>`;
  }).join('')}</ul></section>`;
}

// Tekst do skopiowania w lekcji: <pre class="kopiuj">…</pre> dostaje ramkę z przyciskiem „Kopiuj”. W środku zwykły tekst
// z podziałem na wiersze; kopiuje się dokładnie to, co widać. Bez schowka (starsza przeglądarka, brak zgody) tekst
// zostaje zaznaczony i kopiuje go execCommand albo sam czytelnik.
async function doSchowka(pre) {
  try { await navigator.clipboard.writeText(pre.textContent); return true; } catch (e) { /* niżej: starszy sposób */ }
  const zazn = window.getSelection(), zakres = document.createRange();
  zakres.selectNodeContents(pre);
  zazn.removeAllRanges();
  zazn.addRange(zakres);
  try { return document.execCommand('copy'); } catch (e) { return false; }
}
function ramkiKopiowania(el) {
  $$('pre.kopiuj', el).forEach(pre => {
    const ramka = document.createElement('div'), b = document.createElement('button'), stan = document.createElement('span');
    ramka.className = 'ramka-kopiuj';
    b.type = 'button'; b.className = 'btn jasny'; b.textContent = t('Kopiuj', 'Copy');
    stan.className = 'sr'; stan.setAttribute('role', 'status');
    pre.textContent = pre.textContent.trim();
    pre.replaceWith(ramka);
    ramka.append(b, stan, pre);
    let zegar;
    b.addEventListener('click', async () => {
      const ok = await doSchowka(pre);
      b.textContent = ok ? t('Skopiowano', 'Copied') : t('Zaznaczono, skopiuj ręcznie', 'Selected, copy manually');
      stan.textContent = b.textContent;
      clearTimeout(zegar);
      zegar = setTimeout(() => { b.textContent = t('Kopiuj', 'Copy'); stan.textContent = ''; }, 2500);
    });
  });
}

// Obrazek pomniejszony w tekście: klik, Enter albo spacja otwiera go w pełnym rozmiarze (na telefonie można go wtedy powiększać
// palcami). Esc i powrót fokusu na obrazek zapewnia <dialog>. Obrazek w linku nie jest przyciskiem: Enter otwiera link.
function powiekszanieObrazkow(el) {
  $$('.tresc img', el).forEach(img => {
    const sprawdz = () => {
      if (!img.classList.toggle('powieksz', img.naturalWidth > img.clientWidth * 1.15) || img.closest('a')) return;
      img.tabIndex = 0;
      img.setAttribute('role', 'button');
      img.setAttribute('aria-haspopup', 'dialog');
      img.setAttribute('aria-label', `${t('Powiększ obrazek', 'Enlarge image')}${img.alt ? `: ${img.alt}` : ''}`);
    };
    img.complete ? sprawdz() : img.addEventListener('load', sprawdz, { once: true });
    img.addEventListener('keydown', e => {
      if (img.getAttribute('role') !== 'button' || e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault(); // spacja nie przewija strony
      img.click();
    });
    img.addEventListener('click', () => {
      if (!img.classList.contains('powieksz')) return;
      let d = $('#powiekszenie');
      if (!d) {
        d = document.createElement('dialog');
        d.id = 'powiekszenie'; d.className = 'powiekszenie';
        d.innerHTML = `<form method="dialog"><button class="zamknij">✕</button></form><img alt="">`;
        // Klik w tło zamyka; klik w obrazek przełącza „cały na ekranie” ↔ „2× większy, z przewijaniem”
        d.addEventListener('click', e => {
          if (e.target === d) d.close();
          else if (e.target.tagName === 'IMG') e.target.classList.toggle('pelny');
        });
        document.body.appendChild(d);
      }
      // Okno powstaje raz, a język kursu może się zmienić
      d.setAttribute('aria-label', t('Powiększony obrazek', 'Enlarged image'));
      $('.zamknij', d).setAttribute('aria-label', t('Zamknij powiększenie', 'Close'));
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
let autoUkoncz = null; // obserwator końca lekcji tekstowej (samo zaliczanie), jeden na raz
// k._tresc: treść już wczytana (09b), więc pusta lekcja czeka na film („Wideo w przygotowaniu”), a nie na dostęp
const zamknieta = (k, l) => !!l.platna && !k._tresc && !l.html && !l.quiz && !zrodloWideo(k, l.id);

// Hak edytora (09g-edytor.js): właściciel widzi lekcję ze swoimi propozycjami zmian
function trescLekcji(k, l) { return l.html || ''; }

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
    ? `<a class="btn" href="${link(next)}" data-ukoncz title="${t('Następna lekcja', 'Next lesson')} (Shift+N)">${t('Dalej', 'Next')}<small>${esc(next.title)}</small></a>`
    : `<a class="btn" href="#/${k.slug}" data-ukoncz>${t('Zakończ kurs', 'Finish the course')}<small>${t('wróć do programu', 'back to the syllabus')}</small></a>`;
  const tresc = zamk ? '' : trescLekcji(k, l);
  app.innerHTML = `<div class="odtw">
    <nav class="spis" id="spis" aria-label="${t('Spis treści kursu', 'Course contents')}">${spisTresci(k, l)}</nav>
    <div class="zaslona" id="zaslona"></div>
    <article class="lekcja${l.type === 'video' ? ' z-wideo' : ''}">
      <p class="kicker"><a href="#/${k.slug}">${t('Rozdział', 'Chapter')} ${l.ci + 1}</a> · ${esc(ch.title)} · ${t('lekcja', 'lesson')} ${l.li + 1} ${t('z', 'of')} ${ch.lessons.length}</p>
      <h1>${esc(l.title)}</h1>
      ${zamk ? `<div class="blokada" id="blokada" data-dostep="${esc(dostepKursu(k.slug))}"><p>${dostepKursu(k.slug) === 'logowanie'
        ? t('<b>Ta lekcja jest dostępna po zalogowaniu.</b> Kurs jest bezpłatny, wystarczy konto House of EBM. Program kursu i lekcje z podglądem są otwarte bez logowania.', '<b>This lesson is available after signing in.</b> The course is free, a House of EBM account is enough. The syllabus and preview lessons are open without signing in.')
        : t('<b>Ta lekcja jest w pełnej wersji kursu.</b> Program kursu i lekcje z podglądem są otwarte bez logowania.', '<b>This lesson is part of the full course.</b> The syllabus and preview lessons are open without signing in.')}</p></div>` : `
      ${l.type === 'video' ? `<div class="wideo" id="wideo"></div><p class="wznow" id="wznow" hidden></p>` : ''}
      ${tresc ? `<div class="tresc">${tresc}</div>` : ''}
      ${materialy(k, l)}
      ${l.quiz ? `<div class="quiz" id="quiz"></div>` : ''}`}
      <div class="koniec"${zamk ? ' hidden' : ''}>
        <p class="ukonczona" id="ukonczona" role="status"${p.done.includes(l.id) ? '' : ' hidden'}><span class="znak ok" aria-hidden="true"></span>${t('Lekcja ukończona', 'Lesson completed')} <button type="button" class="link" id="cofnij">${t('cofnij', 'undo')}</button></p>
        <button type="button" class="link skroty" id="skrotyBtn" aria-haspopup="dialog">${t('Skróty klawiszowe', 'Keyboard shortcuts')}</button>
      </div>
      <nav class="dalej" aria-label="${t('Nawigacja lekcji', 'Lesson navigation')}">
        ${prev ? `<a class="wstecz" href="${link(prev)}" title="${t('Poprzednia lekcja', 'Previous lesson')} (Shift+P)"><small>← ${t('Poprzednia', 'Previous')}</small>${esc(prev.title)}</a>` : '<span></span>'}
        ${dalej}
      </nav>
    </article>
  </div>
  <div class="dol">
    ${prev ? `<a href="${link(prev)}" aria-label="${t('Poprzednia lekcja', 'Previous lesson')}">←</a>` : '<span class="nic" aria-hidden="true">←</span>'}
    <button class="spisbtn" id="spisBtn" aria-controls="spis" aria-expanded="false">${t('Spis treści', 'Contents')}<small>${l.nr + 1}/${k.lekcje.length}</small></button>
    <a href="${next ? link(next) : `#/${k.slug}`}" data-ukoncz aria-label="${next ? t('Następna lekcja', 'Next lesson') : t('Zakończ kurs', 'Finish the course')}">${next ? '→' : '✓'}</a>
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
  ramkiKopiowania(app);
  if (l.quiz) quiz(k, l, $('#quiz', app));
  let reczne = false;
  // Ukończenie jest automatyczne (tekst: doczytany koniec, film: 90%, quiz: sprawdzone odpowiedzi); ręcznie można je tylko cofnąć
  $('#cofnij', app).addEventListener('click', () => {
    reczne = true;
    Postep.cofnij(k.slug, l.id);
    odswiezZnaki(k, l);
  });
  $('#skrotyBtn', app).addEventListener('click', pokazSkroty);
  // „Dalej” (i Shift+N) zalicza lekcję tekstową. Film zalicza się dopiero po obejrzeniu 90% (07-wideo.js), bo tak liczy
  // go certyfikat; wyjątek: lekcja wideo bez filmu („Wideo w przygotowaniu”). Quiz zalicza się po sprawdzeniu odpowiedzi.
  const dalejZalicza = !zamk && (l.type === 'text' || (l.type === 'video' && !zrodloWideo(k, l.id)));
  $$('[data-ukoncz]', app).forEach(a => a.addEventListener('click', () => { if (dalejZalicza) Postep.ukoncz(k.slug, l.id); }));
  // Lekcja tekstowa zalicza się sama: koniec lekcji jest na ekranie i minął czas szybkiego czytania
  // (ok. 360 słów/min, od 5 do 45 s). „cofnij” wyłącza to do następnego wejścia.
  if (autoUkoncz) autoUkoncz.disconnect();
  autoUkoncz = null;
  if (l.type === 'text' && !zamk && !p.done.includes(l.id) && typeof IntersectionObserver !== 'undefined') {
    const koniec = $('.koniec', app), slowa = ($('.tresc', app)?.textContent || '').split(/\s+/).filter(Boolean).length;
    const od = Date.now(), min = Math.min(45, Math.max(5, slowa / 6)) * 1000;
    let zegar = null;
    const obs = autoUkoncz = new IntersectionObserver(([e]) => {
      clearTimeout(zegar);
      if (!e.isIntersecting) return;
      zegar = setTimeout(() => {
        if (autoUkoncz !== obs || reczne || !document.body.contains(koniec)) return;
        obs.disconnect();
        Postep.ukoncz(k.slug, l.id);
        odswiezZnaki(k, l);
      }, Math.max(0, od + min - Date.now()));
    });
    obs.observe(koniec);
  }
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
    $('.sr', a).textContent = ok ? t(' (ukończona)', ' (completed)') : '';
  });
  $$('.spis .ile[data-rozdz]', app).forEach(s => { const ch = k.chapters[+s.dataset.rozdz]; s.textContent = `${ch.lessons.filter(x => done.has(x.id)).length}/${ch.lessons.length}`; });
  const ile = $('#spisIle', app);
  if (ile) ile.textContent = `${k.lekcje.filter(x => done.has(x.id)).length}/${k.lekcje.length}`;
  const u = $('#ukonczona', app);
  if (u) u.hidden = !done.has(l.id);
  pasekGorny(k);
}
