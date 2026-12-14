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
  const ODBLOKUJ = 'Możesz poprosić o odblokowanie (3 nowe próby): napisz na info@houseofebm.com. Pierwsze odblokowanie przysługuje zawsze (<a href="../regulamin/#certyfikat">Regulamin, § 8</a>).';
  // Licznik prób: d = {proby, limit, zostalo, zaliczony, zablokowany} z GET/POST /api/quiz
  const pokazProby = d => {
    const p = $('#proby', el), s = $('#sprawdz', el);
    if (!p) return;
    p.classList.remove('brakuje'); // czerwone wyróżnienie (styl .brakuje z shell.html)
    if (!zalogowany()) {
      // Kurs otwarty (EBM 001, AI 001): certyfikat tylko przy płatnym dostępie, więc bez obietnicy certyfikatu za samo konto
      const otwarty = !(KATALOG.kursy.find(x => x.slug === k.slug) || {}).dostep;
      p.innerHTML = otwarty
        ? 'Bez logowania wynik pokazuje tylko liczbę poprawnych odpowiedzi i zostaje w tej przeglądarce. <button type="button" class="link">Zaloguj się</button>, żeby zdawać na konto: zobaczysz, które odpowiedzi są błędne, a wynik zapisze się na każdym urządzeniu.'
        : 'Wynik bez logowania nie liczy się do certyfikatu i pokazuje tylko liczbę poprawnych odpowiedzi. <button type="button" class="link">Zaloguj się</button>, żeby zdawać na konto: zobaczysz, które odpowiedzi są błędne, a do zaliczenia masz 3 próby.';
      const z = $('button', p);
      if (typeof KONTO !== 'undefined' && KONTO.otworz) z.addEventListener('click', () => KONTO.otworz()); else z.replaceWith('Zaloguj się');
    } else if (!d) { p.textContent = ''; return; }
    else if (d.zaliczony) p.textContent = 'Quiz zaliczony. Kolejne próby nie zmniejszają limitu i nie obniżą wyniku.';
    else if (d.zablokowany) {
      p.innerHTML = `Wykorzystane ${Number(d.proby)} z ${Number(d.limit)} prób. Quiz jest zablokowany. ${ODBLOKUJ}`;
      p.classList.add('brakuje');
      if (s) { s.disabled = true; s.textContent = 'Quiz zablokowany'; }
      $$('input', el).forEach(x => { x.disabled = true; });
    } else if (d.zostalo === 1) {
      p.textContent = `Została ostatnia próba z ${d.limit}. Sprawdź odpowiedzi przed wysłaniem: po nieudanej próbie quiz się zablokuje i odblokować go może tylko House of EBM.`;
      p.classList.add('brakuje');
      if (s && !s.classList.contains('jasny')) s.textContent = 'Sprawdź odpowiedzi (ostatnia próba)';
    } else p.textContent = `Do zaliczenia quizu masz ${d.limit} próby na koncie. Zostały: ${d.zostalo}.`;
    p.hidden = !p.textContent;
    // Na koncie liczy się wynik z serwera, nie z przeglądarki (np. z ćwiczenia bez logowania)
    const nb = $('#najlepszy', el);
    if (nb && d) { nb.textContent = d.najlepszy != null ? `Twój najlepszy wynik na koncie: ${d.najlepszy} z ${pytania.length}` : ''; nb.hidden = !nb.textContent; }
  };
  const rysuj = () => {
    const nb = najlepszy();
    el.innerHTML = `<p class="meta" id="najlepszy"${nb != null && !(naSerwerze && zalogowany()) ? '' : ' hidden'}>${nb != null ? `Twój najlepszy wynik: ${nb} z ${pytania.length}` : ''}</p>` +
      (naSerwerze ? '<p class="meta proby" id="proby" role="status" hidden></p>' : '') +
      pytania.map((q, qi) => `<fieldset class="pyt" id="pyt${qi}">
      <legend class="sr">Pytanie ${qi + 1}</legend>
      <div class="tr">${/^<p>/.test(q.prompt) ? q.prompt.replace(/^<p>/, `<p>${qi + 1}. `) : `${qi + 1}. ${q.prompt}`}</div>
      <p class="wsk">${q.multi ? 'Zaznacz wszystkie poprawne odpowiedzi.' : 'Zaznacz jedną odpowiedź.'}</p>
      ${q.choices.map((c, ci) => `<label class="odp"><input type="${q.multi ? 'checkbox' : 'radio'}" name="q${qi}" value="${ci}"><span>${c.text}</span><span class="ozn"></span></label>`).join('')}
      <div class="dlaczego" hidden>${q.why || ''}</div>
    </fieldset>`).join('') +
      `<p class="wynik" id="wynik" hidden></p><p class="brakuje" id="brakuje" role="alert" hidden></p><button class="btn" id="sprawdz" type="button">Sprawdź odpowiedzi</button>`;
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
      b.textContent = `Odpowiedz na wszystkie pytania. Bez odpowiedzi: ${puste.map(i => i + 1).join(', ')}.`;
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
    Postep.quiz(k.slug, l.id, dobrze, odp);
    koniec(dobrze, przed);
  };
  // Zaznacza odpowiedzi pytania wg klucza (poprawne[ci] = true/false); zwraca, czy pytanie jest dobrze
  const oznacz = (qi, poprawne) => {
    let ok = true;
    $$(`input[name="q${qi}"]`, el).forEach((p, ci) => {
      const wiersz = p.closest('.odp'), poprawna = poprawne[ci];
      p.disabled = true;
      if (poprawna !== p.checked) ok = false;
      if (poprawna) { wiersz.classList.add('dobrze'); $('.ozn', wiersz).textContent = p.checked ? '✓ poprawna' : 'poprawna'; }
      else if (p.checked) { wiersz.classList.add('zle'); $('.ozn', wiersz).textContent = '✗ błędna'; }
    });
    return ok;
  };
  // Ocena na serwerze (POST /api/quiz, worker/src/certyfikaty.js). Na koncie: wynik i które pytania są dobrze, poprawne
  // odpowiedzi i wyjaśnienia dopiero po zaliczeniu; wynik zapisuje serwer. Bez logowania: tylko wynik ogólny.
  const sprawdzNaSerwerze = async odp => {
    const s = $('#sprawdz', el), b = $('#brakuje', el), wejscia = $$('input', el);
    if (typeof KONTO === 'undefined' || !KONTO.api) { b.textContent = 'Zaloguj się, żeby sprawdzić odpowiedzi.'; b.hidden = false; return; }
    s.disabled = true; s.textContent = 'Sprawdzam…'; wejscia.forEach(p => { p.disabled = true; });
    const { status, d } = await KONTO.api('POST', adres(), { odp });
    if (status !== 200) {
      s.disabled = false; s.textContent = 'Sprawdź odpowiedzi'; wejscia.forEach(p => { p.disabled = false; });
      b.textContent = status === 401 ? 'Sesja wygasła. Zaloguj się ponownie, żeby sprawdzić odpowiedzi.'
        : status === 400 ? 'Quiz się zmienił. Odśwież stronę i odpowiedz jeszcze raz.'
        : status === 429 ? 'Za dużo prób bez logowania. Zaloguj się albo spróbuj za godzinę.'
        : d && d.blad === 'limit_prob' ? 'Wykorzystane wszystkie próby. Quiz jest zablokowany.'
        : 'Nie udało się sprawdzić odpowiedzi. Spróbuj ponownie za chwilę.';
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
      else if (d.wyniki[qi]) $$(`input[name="q${qi}"]`, el).forEach(p => { if (p.checked) { p.closest('.odp').classList.add('dobrze'); $('.ozn', p.closest('.odp')).textContent = '✓ poprawna'; } });
      else { f.classList.add('pusta'); $('.wsk', f).textContent = 'Błędna odpowiedź. Poprawne odpowiedzi i wyjaśnienia zobaczysz po zaliczeniu quizu.'; }
      const why = (d.why && d.why[qi]) || q.why;
      if (d.poprawne && why) { const w = $('.dlaczego', f); w.innerHTML = why; w.hidden = false; }
    });
    Postep.quiz(k.slug, l.id, d.dobrze, odp);
    koniec(d.dobrze, przed, d.zaliczony ? '' : ` · do zaliczenia: co najmniej ${Math.ceil(d.prog * d.z - 1e-9)} z ${d.z}`);
    if (d.zapisano) pokazProby(d);
    else if (d.zaliczony) $('#wynik', el).textContent += ' · zaloguj się, żeby zaliczyć quiz na koncie';
  };
  const koniec = (dobrze, przed, dopisek = '') => {
    Postep.ukoncz(k.slug, l.id);
    odswiezZnaki(k, l);
    const wynik = $('#wynik', el);
    wynik.hidden = false;
    wynik.textContent = `Wynik: ${dobrze} z ${pytania.length}` + (przed != null && przed > dobrze ? ` · najlepszy: ${przed} z ${pytania.length}` : '') + dopisek;
    const s = $('#sprawdz', el);
    s.textContent = 'Spróbuj jeszcze raz';
    s.classList.add('jasny');
    s.removeEventListener('click', sprawdz);
    s.addEventListener('click', () => { rysuj(); el.scrollIntoView({ block: 'start' }); });
    wynik.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  rysuj();
}
