// Quiz do samodzielnego sprawdzenia: jednokrotny (radio) albo wielokrotny wybór (checkbox), wynik i wyjaśnienia.
// Sprawdza dopiero, gdy każde pytanie ma odpowiedź; zapisuje najlepszy wynik.
function quiz(k, l, el) {
  const pytania = l.quiz;
  const najlepszy = () => Postep.wczytaj(k.slug).quiz[l.id];
  const rysuj = () => {
    const nb = najlepszy();
    el.innerHTML = (nb != null ? `<p class="meta">Twój najlepszy wynik: ${nb} z ${pytania.length}</p>` : '') +
      pytania.map((q, qi) => `<fieldset class="pyt" id="pyt${qi}">
      <legend class="sr">Pytanie ${qi + 1}</legend>
      <div class="tr">${/^<p>/.test(q.prompt) ? q.prompt.replace(/^<p>/, `<p>${qi + 1}. `) : `${qi + 1}. ${q.prompt}`}</div>
      <p class="wsk">${q.multi ? 'Zaznacz wszystkie poprawne odpowiedzi.' : 'Zaznacz jedną odpowiedź.'}</p>
      ${q.choices.map((c, ci) => `<label class="odp"><input type="${q.multi ? 'checkbox' : 'radio'}" name="q${qi}" value="${ci}"><span>${c.text}</span><span class="ozn"></span></label>`).join('')}
      <div class="dlaczego" hidden>${q.why || ''}</div>
    </fieldset>`).join('') +
      `<p class="wynik" id="wynik" hidden></p><p class="brakuje" id="brakuje" role="alert" hidden></p><button class="btn" id="sprawdz" type="button">Sprawdź odpowiedzi</button>`;
    $('#sprawdz', el).addEventListener('click', sprawdz);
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
    let dobrze = 0;
    pytania.forEach((q, qi) => {
      let ok = true;
      $$(`input[name="q${qi}"]`, el).forEach((p, ci) => {
        const wiersz = p.closest('.odp'), poprawna = q.choices[ci].ok;
        p.disabled = true;
        if (poprawna !== p.checked) ok = false;
        if (poprawna) { wiersz.classList.add('dobrze'); $('.ozn', wiersz).textContent = p.checked ? '✓ poprawna' : 'poprawna'; }
        else if (p.checked) { wiersz.classList.add('zle'); $('.ozn', wiersz).textContent = '✗ błędna'; }
      });
      if (ok) dobrze++;
      if (q.why) $('.dlaczego', $(`#pyt${qi}`, el)).hidden = false;
    });
    const przed = najlepszy();
    // Zaznaczone odpowiedzi (indeksy) idą też na konto: certyfikat liczy wynik po stronie serwera (09c-postep.js)
    const odp = pytania.map((q, qi) => $$(`input[name="q${qi}"]`, el).map((p, ci) => p.checked ? ci : -1).filter(ci => ci >= 0));
    Postep.quiz(k.slug, l.id, dobrze, odp);
    Postep.ukoncz(k.slug, l.id);
    odswiezZnaki(k, l);
    const wynik = $('#wynik', el);
    wynik.hidden = false;
    wynik.textContent = `Wynik: ${dobrze} z ${pytania.length}` + (przed != null && przed > dobrze ? ` · najlepszy: ${przed} z ${pytania.length}` : '');
    const s = $('#sprawdz', el);
    s.textContent = 'Spróbuj jeszcze raz';
    s.classList.add('jasny');
    s.removeEventListener('click', sprawdz);
    s.addEventListener('click', () => { rysuj(); el.scrollIntoView({ block: 'start' }); });
    wynik.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };
  rysuj();
}
