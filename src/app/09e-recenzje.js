// Recenzje kursu na stronie kursu (Worker: worker/src/recenzje.js). Ocena przydatności 1–5 gwiazdek, krótki komentarz
// i podpis. Publiczne są tylko recenzje zatwierdzone przez autora w /admin/; kursant widzi stan własnej recenzji.
// Ocenić może zalogowany z dostępem do kursu (sprawdza Worker: pole „mozna”). Hak: stronaKursu (po 09b i 09c).
(() => {
  const API = KATALOG.api || (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://localhost:8787' : null);
  if (!API || typeof KONTO === 'undefined' || typeof document.createElement !== 'function') return; // bez Workera albo w testach Node
  const TEKST_MAX = 1500;
  const STAN = () => ({ oczekuje: t('czeka na zatwierdzenie przez autora', 'awaiting approval by the author'), opublikowana: t('opublikowana', 'published'), odrzucona: t('nieopublikowana', 'not published') });
  const BLEDY = () => ({ zla_ocena: t('Wybierz od 1 do 5 gwiazdek.', 'Choose from 1 to 5 stars.'), zly_podpis: t('Podpis: 2–40 znaków, np. imię i pierwsza litera nazwiska (bez e-maila i linków).', 'Signature: 2–40 characters, e.g. first name and last initial (no e-mail or links).'),
    za_dlugi_tekst: t(`Komentarz może mieć najwyżej ${TEKST_MAX} znaków.`, `The comment can be at most ${TEKST_MAX} characters.`), brak_dostepu: t('Kurs mogą ocenić osoby z dostępem do kursu.', 'Only people with access to the course can rate it.'), za_duzo: t('Za dużo prób. Spróbuj za godzinę.', 'Too many attempts. Try again in an hour.'),
    niezalogowany: t('Zaloguj się ponownie.', 'Sign in again.'), siec: t('Brak połączenia. Spróbuj ponownie.', 'No connection. Try again.') });
  const gw = n => { n = Math.min(5, Math.max(0, Math.round(Number(n) || 0))); return `<span class="r-gw" aria-hidden="true">${'★'.repeat(n)}<i>${'★'.repeat(5 - n)}</i></span>`; };
  // Średnia jako gwiazdki z ułamkowym wypełnieniem i liczba „4,5”
  const liczba = n => Number(n).toLocaleString(t('pl-PL', 'en-GB'), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  function odznaka(o) {
    const sr = Math.min(5, Math.max(0, Number(o.srednia) || 0)), ile = Math.max(0, Math.round(Number(o.ile) || 0));
    return `<span class="r-odz"><span class="r-pas" aria-hidden="true"><span style="width:${(sr / 5 * 100).toFixed(1)}%"></span></span>` +
      `<b>${esc(liczba(sr))}</b><span class="sr"> ${t('na 5', 'out of 5')}</span> <span class="r-ile">(${esc(ocenSlownie(ile))})</span></span>`;
  }
  // Skąd pochodzą opinie i jak je sprawdzamy (art. 6 ust. 4 pkt 7 ustawy o przeciwdziałaniu nieuczciwym praktykom rynkowym).
  // Widoczne, gdy kurs ma choć jedną opinię, a w katalogu pod listą. Tekst ustala PRAWNE; ma się zgadzać z Regulaminem § 14 i z Workerem.
  const notaOpinii = () => t('Opinię może dodać tylko osoba zalogowana, która ma dostęp do kursu. Dostęp do kursów płatnych sprawdzamy automatycznie. Kursy bezpłatne może ocenić każda zalogowana osoba. Każdą opinię czytamy przed publikacją.',
    'Only logged-in users with access to the course can add a review. For paid courses we check this access automatically. Free courses can be reviewed by any logged-in user. We read every review before publishing it.');
  // Recenzje przeniesione z Thinkific: dopisek i objaśnienie w języku kursu (course.json → lang)
  const ZRODLO = {
    pl: { dopisek: 'opinia z Thinkific', nota: 'Recenzje oznaczone „opinia z Thinkific” wystawili użytkownicy platformy Thinkific, na której kurs był wcześniej dostępny. Przenieśliśmy je bez zmian w treści i ocenie; podpis skróciliśmy do imienia i inicjału.' },
    en: { dopisek: 'review from Thinkific', nota: 'Reviews marked “review from Thinkific” were written by users of Thinkific, where this course was previously available. We moved them here without changing their text or rating; names are shortened to first name and initial.' } };
  const zrodloTeksty = k => ZRODLO[((KATALOG.kursy.find(x => x.slug === k.slug) || {}).lang) === 'en' ? 'en' : 'pl'];
  const ocenSlownie = n => JEZYK === 'en' ? `${n} ${n === 1 ? 'rating' : 'ratings'}` : `${n} ${n === 1 ? 'ocena' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'oceny' : 'ocen'}`;
  const data = sek => new Date(sek * 1000).toLocaleDateString(t('pl-PL', 'en-GB'), { month: 'long', year: 'numeric' });

  function recenzja(r, zt = ZRODLO.pl) {
    const o = Math.min(5, Math.max(0, Math.round(Number(r.ocena) || 0)));
    return `<li class="r-item"><p class="r-gora">${gw(o)}<span class="sr">${t(`Ocena ${o} na 5.`, `Rated ${o} out of 5.`)}</span> <b>${esc(r.podpis)}</b> <span class="r-data">${r.zrodlo === 'thinkific' ? zt.dopisek : r.kiedy ? esc(data(r.kiedy)) : ''}</span></p>
      ${r.tytul ? `<p class="r-tyt">${esc(r.tytul)}</p>` : ''}${r.tekst ? `<p class="r-tekst">${esc(r.tekst)}</p>` : ''}</li>`;
  }
  function wybor(ocena) {
    return `<fieldset class="r-wybor"><legend>${t('Na ile przydatny był dla Ciebie ten kurs?', 'How useful was this course for you?')}</legend><span class="r-gwiazdy">${[1, 2, 3, 4, 5].map(n =>
      `<input type="radio" name="rOcena" id="rO${n}" value="${n}"${n === ocena ? ' checked' : ''}><label for="rO${n}" title="${n} ${t('na 5', 'out of 5')}"><span aria-hidden="true">★</span><span class="sr">${n} ${t('na 5', 'out of 5')}</span></label>`).join('')}</span></fieldset>`;
  }

  function rysuj(sek, k, d) {
    const moja = d.moja, ile = d.ile || 0, zt = zrodloTeksty(k);
    const naglowek = ile ? `<p class="r-srednia">${odznaka(d)}</p>` : `<p class="r-brak">${t('Ten kurs nie ma jeszcze opublikowanych recenzji.', 'This course has no published reviews yet.')}</p>`;
    let forma = '';
    if (moja && !sek._edycja) {
      forma = `<div class="r-moja"><p><b>${t('Twoja recenzja', 'Your review')}</b> (${esc(STAN()[moja.stan] || moja.stan)}): ${gw(moja.ocena)} ${moja.tekst ? esc(moja.tekst.length > 140 ? moja.tekst.slice(0, 140) + '…' : moja.tekst) : ''}</p>
        <p><button type="button" class="link" data-r="edytuj">${t('Popraw', 'Edit')}</button> · <button type="button" class="link" data-r="usun">${t('Usuń', 'Delete')}</button></p><p class="r-stan zle" role="status"></p></div>`;
    } else if (d.mozna) {
      const m = moja || {};
      forma = `<form class="r-form" novalidate><h3>${moja ? t('Popraw recenzję', 'Edit your review') : t('Oceń kurs', 'Rate the course')}</h3>${wybor(m.ocena)}
        <label for="rTekst">${t('Komentarz', 'Comment')} <span class="wsk">(${t('opcjonalnie', 'optional')})</span></label>
        <textarea id="rTekst" rows="4" maxlength="${TEKST_MAX}" placeholder="${t('Co Ci się przydało? Co warto poprawić?', 'What was useful? What could be improved?')}">${esc(m.tekst || '')}</textarea>
        <label for="rPodpis">${t('Podpis pod recenzją', 'Signature under your review')}</label>
        <input id="rPodpis" type="text" maxlength="40" autocomplete="off" placeholder="${t('np. Anna K.', 'e.g. Anna K.')}" value="${esc(m.podpis || '')}">
        <p class="wsk">${t('Recenzja ukaże się po zatwierdzeniu przez autora kursu. Podpis będzie widoczny publicznie, adres e-mail nie.', 'Your review will appear after the course author approves it. The signature will be public, your e-mail address will not.')}</p>
        <p class="r-stan" role="status" aria-live="polite"></p>
        <p><button class="btn" type="submit">${t('Wyślij recenzję', 'Submit review')}</button>${moja ? ` <button type="button" class="btn jasny" data-r="anuluj">${t('Anuluj', 'Cancel')}</button>` : ''}</p></form>`;
    } else if (d.mozna === undefined) { // bez sesji (także po jej wygaśnięciu) Worker nie podaje „mozna”
      forma = `<p class="r-zaloguj">${t('Uczysz się w tym kursie? <button type="button" class="link" data-r="zaloguj">Zaloguj się</button>, żeby ocenić jego przydatność.', 'Taking this course? <button type="button" class="link" data-r="zaloguj">Sign in</button> to rate how useful it is.')}</p>`;
    }
    sek.innerHTML = `<h2 id="recenzjeTytul" tabindex="-1">${t('Recenzje', 'Reviews')}</h2>${naglowek}${forma}${ile ? `<ol class="r-lista">${d.lista.map(r => recenzja(r, zt)).join('')}</ol><p class="r-zrodlo">${esc(notaOpinii())}</p>` : ''}${(d.lista || []).some(r => r.zrodlo === 'thinkific') ? `<p class="r-zrodlo"${zt === ZRODLO.en ? ' lang="en"' : ''}>${esc(zt.nota)}</p>` : ''}`;
    const f = $('form', sek);
    if (f) f.addEventListener('submit', e => wyslij(e, sek, k, d));
    $$('[data-r]', sek).forEach(b => b.addEventListener('click', async () => {
      const a = b.dataset.r;
      if (a === 'zaloguj') return KONTO.otworz();
      if (a === 'edytuj') { sek._edycja = true; rysuj(sek, k, d); const p = $('input[name=rOcena]:checked', sek) || $('#rO5', sek); p.focus(); return; }
      if (a === 'anuluj') { sek._edycja = false; rysuj(sek, k, d); $('[data-r=edytuj]', sek).focus(); return; }
      if (a === 'usun') {
        if (!confirm(t('Usunąć Twoją recenzję tego kursu?', 'Delete your review of this course?'))) return;
        b.disabled = true;
        const { status, d: w } = await KONTO.api('POST', `/api/recenzje/${k.slug}/usun`);
        if (status !== 200) { b.disabled = false; $('.r-stan', sek).textContent = BLEDY()[w.blad] || t('Nie udało się usunąć. Spróbuj ponownie.', 'Could not delete. Try again.'); return; }
        await wczytaj(sek, k);
        $('h2', sek).focus();
      }
    }));
  }

  async function wyslij(e, sek, k, d) {
    e.preventDefault();
    const f = e.target, st = $('.r-stan', f), btn = $('button[type=submit]', f);
    const o = $('input[name=rOcena]:checked', f);
    const pokaz = (tekst, zle) => { st.textContent = tekst; st.className = 'r-stan' + (zle ? ' zle' : ''); };
    if (!o) { pokaz(BLEDY().zla_ocena, true); $('#rO1', f).focus(); return; }
    btn.disabled = true; pokaz(t('Wysyłam…', 'Sending…'));
    const { status, d: w } = await KONTO.api('POST', `/api/recenzje/${k.slug}`, { ocena: +o.value, tekst: $('#rTekst', f).value, podpis: $('#rPodpis', f).value });
    btn.disabled = false;
    if (status !== 200) { pokaz(BLEDY()[w.blad] || t('Nie udało się wysłać. Spróbuj ponownie.', 'Could not send. Try again.'), true); return; }
    sek._edycja = false;
    // Wysłana bez zmian opublikowana recenzja zostaje opublikowana: wtedy bez podziękowania
    const dzieki = w.moja.stan === 'oczekuje' ? t('Dziękuję! Recenzja trafiła do zatwierdzenia.', 'Thank you! Your review has been sent for approval.') : '';
    if (!await wczytaj(sek, k)) { pokaz(dzieki); return; }
    const m = $('.r-moja', sek);
    if (m && dzieki) m.insertAdjacentHTML('afterbegin', `<p class="r-ok" tabindex="-1">${dzieki}</p>`);
    ($('.r-ok', sek) || $('h2', sek)).focus();
  }

  async function wczytaj(sek, k) {
    const { status, d } = await KONTO.api('GET', `/api/recenzje/${k.slug}`);
    if (status !== 200 || !app.contains(sek)) return false; // błąd albo kursant jest już na innej stronie
    sek.hidden = false;
    sek._dane = d;
    tytul(sek, d);
    rysuj(sek, k, d);
    return true;
  }
  // Średnia pod tytułem kursu
  function tytul(sek, d) {
    const h1 = $('.strona h1', app);
    let n = $('.r-tytul', app);
    if (h1 && d.ile && !n) { n = document.createElement('p'); n.className = 'r-tytul'; h1.after(n); }
    if (n) {
      if (d.ile) { n.innerHTML = `<button type="button" class="r-do" title="${t('Przejdź do recenzji', 'Go to reviews')}">${odznaka(d)}</button>`; $('button', n).addEventListener('click', () => { sek.scrollIntoView({ behavior: 'smooth' }); $('h2', sek).focus({ preventScroll: true }); }); }
      else n.parentNode.removeChild(n);
    }
  }

  // Sekcja na końcu strony kursu. 09c może przerysować stronę (postęp z innego urządzenia): wtedy wstawiamy ją z powrotem.
  let obserwator = null;
  const stronaKursuBez = stronaKursu;
  stronaKursu = function (k) {
    stronaKursuBez(k);
    if (obserwator) obserwator.disconnect();
    const sek = document.createElement('section');
    sek.className = 'r-sekcja'; sek.id = 'recenzje'; sek.hidden = true; sek.setAttribute('aria-labelledby', 'recenzjeTytul');
    const wstaw = () => { const s = $('.strona', app); if (s && !s.contains(sek)) { s.appendChild(sek); if (sek._dane) tytul(sek, sek._dane); } };
    wstaw();
    const tu = location.hash;
    obserwator = new MutationObserver(() => { if (location.hash !== tu) { obserwator.disconnect(); return; } wstaw(); });
    obserwator.observe(app, { childList: true });
    wczytaj(sek, k);
  };

  // Katalog: ocena przy każdym kursie (jedno zapytanie o oceny wszystkich kursów, zapamiętane na 5 minut)
  let oceny = null, ocenyCzas = 0;
  async function wszystkieOceny() {
    if (oceny && Date.now() - ocenyCzas < 300000) return oceny;
    const { status, d } = await KONTO.api('GET', '/api/recenzje');
    if (status === 200 && d && d.oceny) { oceny = d.oceny; ocenyCzas = Date.now(); }
    return oceny; // null: API nie odpowiada, wtedy katalog nie pokazuje ocen (zamiast „Jeszcze bez ocen”)
  }
  // Po każdym narysowaniu listy, także po zmianie filtra
  const listaBez = listaKatalogu;
  listaKatalogu = function () {
    listaBez();
    const tu = location.hash;
    wszystkieOceny().then(o => {
      if (!o || location.hash !== tu) return;
      $$('.katalog li > a[href^="#/"]', app).forEach(a => {
        const slug = a.getAttribute('href').slice(2), m = $('.meta', a);
        if (!m || $('.r-odz', a)) return;
        if (a.classList.contains('druga') && !(o[slug] && o[slug].ile)) return; // wersja EN w kafelku: tylko gdy ma oceny
        m.insertAdjacentHTML('afterbegin', o[slug] && o[slug].ile ? odznaka(o[slug]) + ' · ' : `<span class="r-odz r-bez">${t('Jeszcze bez ocen', 'No ratings yet')}</span> · `);
      });
      // Karta kursu jest linkiem, więc objaśnienie ocen stoi raz, pod listą
      const lista = $('#katalogLista', app);
      if (lista && !$('.r-skad', app) && Object.values(o).some(x => x.ile)) lista.insertAdjacentHTML('afterend', `<details class="r-skad"><summary>${t('Skąd pochodzą oceny?', 'Where do the ratings come from?')}</summary><p>${esc(notaOpinii())}</p><p>${esc(ZRODLO[JEZYK].nota)}</p></details>`);
    });
  };

  const css = document.createElement('style');
  css.textContent = `.r-sekcja{margin-top:36px;scroll-margin-top:56px}.r-sekcja[hidden]{display:none}
  .r-gw{color:#C9A227;letter-spacing:1px;font-size:15px}.r-gw i{font-style:normal;color:var(--hair)}
  .r-srednia{margin:0 0 14px;font-size:17px}.r-srednia .r-pas{font-size:22px}.r-srednia b{font:700 22px var(--display)}
  .r-odz{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}.r-odz b{color:var(--ink);font-weight:700}.r-ile{color:var(--muted)}.r-bez{color:var(--muted)}
  .r-pas{position:relative;display:inline-block;line-height:1;letter-spacing:1px;color:var(--hair)}.r-pas::before{content:"★★★★★"}
  .r-pas span{position:absolute;left:0;top:0;overflow:hidden;white-space:nowrap;color:#C9A227}.r-pas span::before{content:"★★★★★"}
  .r-tytul{margin:-4px 0 10px}.r-do{background:none;border:0;padding:0;font:400 15px var(--sans);color:inherit;cursor:pointer}.r-do:hover b{text-decoration:underline}
  .r-brak,.r-zaloguj{color:var(--muted);font-size:15px}
  .r-lista{list-style:none;padding:0;margin:18px 0 0}.r-item{border-top:1px solid var(--hair);padding:14px 0}.r-item p{margin:0}
  .r-gora{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px}.r-data{color:var(--muted);font-size:13px}.r-tekst{margin-top:6px!important;white-space:pre-line}.r-tyt{margin-top:6px!important;font-weight:600;color:var(--ink)}.r-zrodlo{color:var(--muted);font-size:13px;margin:10px 0 0}.r-skad{color:var(--muted);font-size:13px;margin:14px 0 0}.r-skad summary{cursor:pointer}.r-skad p{margin:8px 0 0}
  .r-form,.r-moja{border:1px solid var(--hair);background:var(--sheet);padding:16px 20px;margin:8px 0 4px}.r-form h3{margin:0 0 8px}.r-moja p{margin:0 0 6px}.r-moja p:last-child{margin:0}
  .r-form label{display:block;font:600 14px var(--sans);margin:12px 0 4px}.r-form .wsk{font-weight:400;color:var(--muted);font-size:13px}
  .r-form textarea,.r-form input[type=text]{width:100%;font:inherit;padding:8px 10px;border:1px solid var(--hair);background:#fff;color:var(--ink-2)}
  .r-wybor{border:0;padding:0;margin:0}.r-wybor legend{font:600 14px var(--sans);padding:0;margin-bottom:2px}.r-gwiazdy{display:inline-flex}
  .r-wybor input{position:absolute;opacity:0;width:1px;height:1px}
  .r-wybor label{margin:0!important;font-size:30px!important;line-height:1;color:var(--hair);cursor:pointer;padding:0 2px}
  .r-wybor label:has(~ input:checked),.r-wybor input:checked+label,.r-gwiazdy:hover label{color:#C9A227}
  .r-gwiazdy label:hover~label{color:var(--hair)}
  .r-wybor input:focus-visible+label{outline:2px solid var(--blood);outline-offset:2px}
  .r-stan{min-height:1.2em;margin:8px 0 0;font-size:14px}.r-stan.zle{color:var(--blood)}.r-moja .r-stan{min-height:0}.r-sekcja h2:focus,.r-ok:focus{outline:none}.r-ok{color:var(--ink);font-weight:600}`;
  document.head.appendChild(css);
})();
