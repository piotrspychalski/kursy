// Quiz do samodzielnego sprawdzenia: jednokrotny (radio) albo wielokrotny wybór (checkbox), wynik i wyjaśnienia.
// Sprawdza dopiero, gdy każde pytanie ma odpowiedź; zapisuje najlepszy wynik.
// Quiz bez kluczy (strona ich nie ma) ocenia serwer: na koncie 3 próby do zaliczenia (licznik nad pytaniami,
// ostrzeżenie przed ostatnią, po 3 nieudanych blokada do odblokowania przez House of EBM); bez logowania sam wynik ogólny.
function quiz(k, l, el) {
  const pytania = l.quiz;
  const najlepszy = () => Postep.wczytaj(k.slug).quiz[l.id];
  const naSerwerze = !pytania.every(q => q.choices.every(c => 'ok' in c));
  const zalogowany = () => typeof KONTO !== 'undefined' && KONTO.stan && KONTO.stan() && KONTO.stan().sesja;
  const adres = () => `/api/quiz/${encodeURIComponent(k.slug)}/${encodeURIComponent(l.id)}`;
  const ODBLOKUJ = t('Możesz poprosić o odblokowanie (3 nowe próby): napisz na info@houseofebm.com. Pierwsze odblokowanie przysługuje zawsze (<a href="../regulamin/#certyfikat">Regulamin, § 8</a>).',
    'You can ask for it to be unlocked (3 new attempts): write to info@houseofebm.com. The first unlock is always granted (<a href="../terms/#certyfikat">Terms of Service, § 8</a>).');
  // Licznik prób: d = {proby, limit, zostalo, zaliczony, zablokowany} z GET/POST /api/quiz
  const pokazProby = d => {
    const p = $('#proby', el), s = $('#sprawdz', el);
    if (!p) return;
    p.classList.remove('brakuje'); // czerwone wyróżnienie (styl .brakuje z shell.html)
    if (!zalogowany()) {
      // Kurs otwarty (EBM 001, AI 001): certyfikat tylko przy płatnym dostępie, więc bez obietnicy certyfikatu za samo konto
      p.innerHTML = !dostepKursu(k.slug)
        ? t('Bez logowania wynik pokazuje tylko liczbę poprawnych odpowiedzi i zostaje w tej przeglądarce. <button type="button" class="link">Zaloguj się</button>, żeby zdawać na konto: zobaczysz, które odpowiedzi są błędne, a wynik zapisze się na każdym urządzeniu.',
          'Without signing in, the result only shows the number of correct answers and stays in this browser. <button type="button" class="link">Sign in</button> to take the quiz on your account: you will see which answers are wrong, and the result is saved on every device.')
        : t('Wynik bez logowania nie liczy się do certyfikatu i pokazuje tylko liczbę poprawnych odpowiedzi. <button type="button" class="link">Zaloguj się</button>, żeby zdawać na konto: zobaczysz, które odpowiedzi są błędne, a do zaliczenia masz 3 próby.',
          'Without signing in, the result does not count towards the certificate and only shows the number of correct answers. <button type="button" class="link">Sign in</button> to take the quiz on your account: you will see which answers are wrong, and you have 3 attempts to pass.');
      const z = $('button', p);
      if (typeof KONTO !== 'undefined' && KONTO.otworz) z.addEventListener('click', () => KONTO.otworz()); else z.replaceWith(t('Zaloguj się', 'Sign in'));
    } else if (!d) { p.textContent = ''; return; }
    else if (d.zaliczony) p.textContent = t('Quiz zaliczony. Kolejne próby nie zmniejszają limitu i nie obniżą wyniku.', 'Quiz passed. Further attempts do not use up the limit and will not lower your result.');
    else if (d.zablokowany) {
      p.innerHTML = t(`Wykorzystane ${Number(d.proby)} z ${Number(d.limit)} prób. Quiz jest zablokowany. ${ODBLOKUJ}`, `${Number(d.proby)} of ${Number(d.limit)} attempts used. The quiz is locked. ${ODBLOKUJ}`);
      p.classList.add('brakuje');
      if (s) { s.disabled = true; s.textContent = t('Quiz zablokowany', 'Quiz locked'); }
      $$('input', el).forEach(x => { x.disabled = true; });
    } else if (d.zostalo === 1) {
      p.textContent = t(`Została ostatnia próba z ${d.limit}. Sprawdź odpowiedzi przed wysłaniem: po nieudanej próbie quiz się zablokuje i odblokować go może tylko House of EBM.`, `This is your last attempt of ${d.limit}. Check your answers before submitting: if it fails, the quiz will be locked and only House of EBM can unlock it.`);
      p.classList.add('brakuje');
      if (s && !s.classList.contains('jasny')) s.textContent = t('Sprawdź odpowiedzi (ostatnia próba)', 'Check answers (last attempt)');
    } else p.textContent = t(`Do zaliczenia quizu masz ${d.limit} próby na koncie. Zostały: ${d.zostalo}.`, `You have ${d.limit} attempts on your account to pass the quiz. Remaining: ${d.zostalo}.`);
    p.hidden = !p.textContent;
    // Na koncie liczy się wynik z serwera, nie z przeglądarki (np. z ćwiczenia bez logowania)
    const nb = $('#najlepszy', el);
    if (nb && d) { nb.textContent = d.najlepszy != null ? t(`Twój najlepszy wynik na koncie: ${d.najlepszy} z ${pytania.length}`, `Your best result on your account: ${d.najlepszy} of ${pytania.length}`) : ''; nb.hidden = !nb.textContent; }
  };
  const rysuj = () => {
    const nb = najlepszy();
    el.innerHTML = `<p class="meta" id="najlepszy"${nb != null && !(naSerwerze && zalogowany()) ? '' : ' hidden'}>${nb != null ? t(`Twój najlepszy wynik: ${nb} z ${pytania.length}`, `Your best result: ${nb} of ${pytania.length}`) : ''}</p>` +
      (naSerwerze ? '<p class="meta proby" id="proby" role="status" hidden></p>' : '') +
      pytania.map((q, qi) => `<fieldset class="pyt" id="pyt${qi}">
      <legend class="sr">${t('Pytanie', 'Question')} ${qi + 1}</legend>
      <div class="tr">${/^<p>/.test(q.prompt) ? q.prompt.replace(/^<p>/, `<p>${qi + 1}. `) : `${qi + 1}. ${q.prompt}`}</div>
      <p class="wsk">${q.multi ? t('Zaznacz wszystkie poprawne odpowiedzi.', 'Select all correct answers.') : t('Zaznacz jedną odpowiedź.', 'Select one answer.')}</p>
      ${q.choices.map((c, ci) => `<label class="odp"><input type="${q.multi ? 'checkbox' : 'radio'}" name="q${qi}" value="${ci}"><span>${c.text}</span><span class="ozn"></span></label>`).join('')}
      <div class="dlaczego" hidden>${q.why || ''}</div>
    </fieldset>`).join('') +
      `<p class="wynik" id="wynik" hidden></p><p class="brakuje" id="brakuje" role="alert" hidden></p><button class="btn" id="sprawdz" type="button">${t('Sprawdź odpowiedzi', 'Check answers')}</button>`;
    $('#sprawdz', el).addEventListener('click', sprawdz);
    if (!naSerwerze || typeof KONTO === 'undefined' || !KONTO.api) return;
    if (!zalogowany()) return pokazProby(null);
    KONTO.api('GET', adres()).then(({ status, d }) => { if (status === 200 && document.body.contains(el)) pokazProby(d); });
  };
  // Odpowiedź usuwa oznaczenie „bez odpowiedzi” z pytania
  el.addEventListener('change', e => { const f = e.target.closest('.pyt'); if (f) f.classList.remove('pusta'); });
  const sprawdz = () => {
    const puste = pytania.map((q, qi) => qi).filter(qi => !$$(`input[name="q${qi}"]`, el).some(p => p.checked));
    $$('.pyt', el).forEach((f, qi) => f.classList.toggle('pusta', puste.includes(qi)));
    const b = $('#brakuje', el);
    if (puste.length) {
      b.textContent = t(`Odpowiedz na wszystkie pytania. Bez odpowiedzi: ${puste.map(i => i + 1).join(', ')}.`, `Answer all questions. Unanswered: ${puste.map(i => i + 1).join(', ')}.`);
      b.hidden = false;
      $(`#pyt${puste[0]} input`, el).focus();
      return;
    }
    b.hidden = true;
    const odp = pytania.map((q, qi) => $$(`input[name="q${qi}"]`, el).map((p, ci) => p.checked ? ci : -1).filter(ci => ci >= 0));
    // Strona nie zna kluczy (build.js i /api/tresc je usuwają), odpowiedzi ocenia serwer; ocena lokalna tylko dla danych z kluczami
    if (naSerwerze) return sprawdzNaSerwerze(odp);
    let dobrze = 0;
    pytania.forEach((q, qi) => {
      if (oznacz(qi, q.choices.map(c => !!c.ok))) dobrze++;
      if (q.why) $('.dlaczego', $(`#pyt${qi}`, el)).hidden = false;
    });
    const przed = najlepszy();
    // Dane z kluczami (tylko podgląd lokalny bez Workera): wynik zostaje w przeglądarce, na konto nie idzie
    Postep.quiz(k.slug, l.id, dobrze);
    koniec(dobrze, przed);
  };
  // Zaznacza odpowiedzi pytania wg klucza (poprawne[ci] = true/false); zwraca, czy pytanie jest dobrze
  const oznacz = (qi, poprawne) => {
    let ok = true;
    $$(`input[name="q${qi}"]`, el).forEach((p, ci) => {
      const wiersz = p.closest('.odp'), poprawna = poprawne[ci];
      p.disabled = true;
      if (poprawna !== p.checked) ok = false;
      if (poprawna) { wiersz.classList.add('dobrze'); $('.ozn', wiersz).textContent = p.checked ? t('✓ poprawna', '✓ correct') : t('poprawna', 'correct'); }
      else if (p.checked) { wiersz.classList.add('zle'); $('.ozn', wiersz).textContent = t('✗ błędna', '✗ wrong'); }
    });
    return ok;
  };
  // Ocena na serwerze (POST /api/quiz, worker/src/certyfikaty.js). Na koncie: wynik i które pytania są dobrze, poprawne
  // odpowiedzi i wyjaśnienia dopiero po zaliczeniu; wynik zapisuje serwer. Bez logowania: tylko wynik ogólny.
  const sprawdzNaSerwerze = async odp => {
    const s = $('#sprawdz', el), b = $('#brakuje', el), wejscia = $$('input', el);
    if (typeof KONTO === 'undefined' || !KONTO.api) { b.textContent = t('Zaloguj się, żeby sprawdzić odpowiedzi.', 'Sign in to check your answers.'); b.hidden = false; return; }
    s.disabled = true; s.textContent = t('Sprawdzam…', 'Checking…'); wejscia.forEach(p => { p.disabled = true; });
    const { status, d } = await KONTO.api('POST', adres(), { odp });
    if (status !== 200) {
      s.disabled = false; s.textContent = t('Sprawdź odpowiedzi', 'Check answers'); wejscia.forEach(p => { p.disabled = false; });
      b.textContent = status === 401 ? t('Sesja wygasła. Zaloguj się ponownie, żeby sprawdzić odpowiedzi.', 'Your session has expired. Sign in again to check your answers.')
        : status === 400 ? t('Quiz się zmienił. Odśwież stronę i odpowiedz jeszcze raz.', 'The quiz has changed. Reload the page and answer again.')
        : status === 429 ? t('Za dużo prób bez logowania. Zaloguj się albo spróbuj za godzinę.', 'Too many attempts without signing in. Sign in or try again in an hour.')
        : d && d.blad === 'limit_prob' ? t('Wykorzystane wszystkie próby. Quiz jest zablokowany.', 'All attempts used. The quiz is locked.')
        : t('Nie udało się sprawdzić odpowiedzi. Spróbuj ponownie za chwilę.', 'Could not check your answers. Try again in a moment.');
      b.hidden = false;
      if (d && d.blad === 'limit_prob') pokazProby({ proby: 3, limit: 3, zablokowany: true });
      return;
    }
    s.disabled = false;
    const przed = d.zapisano ? d.najlepszy : najlepszy();
    pytania.forEach((q, qi) => {
      const f = $(`#pyt${qi}`, el);
      if (d.poprawne) oznacz(qi, q.choices.map((c, ci) => d.poprawne[qi].includes(ci)));
      else if (!d.wyniki) return; // bez logowania: tylko wynik ogólny
      else if (d.wyniki[qi]) $$(`input[name="q${qi}"]`, el).forEach(p => { if (p.checked) { p.closest('.odp').classList.add('dobrze'); $('.ozn', p.closest('.odp')).textContent = t('✓ poprawna', '✓ correct'); } });
      else { f.classList.add('pusta'); $('.wsk', f).textContent = t('Błędna odpowiedź. Poprawne odpowiedzi i wyjaśnienia zobaczysz po zaliczeniu quizu.', 'Wrong answer. You will see the correct answers and explanations after passing the quiz.'); }
      const why = (d.why && d.why[qi]) || q.why;
      if (d.poprawne && why) { const w = $('.dlaczego', f); w.innerHTML = why; w.hidden = false; }
    });
    Postep.quiz(k.slug, l.id, d.dobrze);
    koniec(d.dobrze, przed, d.zaliczony || d.zaliczonyKiedys ? '' : t(` · do zaliczenia: co najmniej ${Math.ceil(d.prog * d.z - 1e-9)} z ${d.z}`, ` · to pass: at least ${Math.ceil(d.prog * d.z - 1e-9)} of ${d.z}`));
    if (d.zapisano) pokazProby({ ...d, zaliczony: d.zaliczonyKiedys }); // raz zaliczony quiz zostaje zaliczony mimo gorszej próby
    else if (d.zaliczony) $('#wynik', el).textContent += t(' · zaloguj się, żeby zaliczyć quiz na koncie', ' · sign in to pass the quiz on your account');
  };
  const koniec = (dobrze, przed, dopisek = '') => {
    Postep.ukoncz(k.slug, l.id);
    if (!document.body.contains(el)) return; // odpowiedź serwera przyszła po przejściu do innej lekcji
    odswiezZnaki(k, l);
    const wynik = $('#wynik', el);
    wynik.hidden = false;
    wynik.textContent = t(`Wynik: ${dobrze} z ${pytania.length}`, `Score: ${dobrze} of ${pytania.length}`) + (przed != null && przed > dobrze ? t(` · najlepszy: ${przed} z ${pytania.length}`, ` · best: ${przed} of ${pytania.length}`) : '') + dopisek;
    const s = $('#sprawdz', el);
    s.textContent = t('Spróbuj jeszcze raz', 'Try again');
    s.classList.add('jasny');
    s.removeEventListener('click', sprawdz);
    s.addEventListener('click', () => { rysuj(); el.scrollIntoView({ block: 'start' }); $('input', el).focus({ preventScroll: true }); });
    wynik.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  rysuj();
}
