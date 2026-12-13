// Quiz do samodzielnego sprawdzenia: jednokrotny (radio) albo wielokrotny wybór (checkbox), wynik i wyjaśnienia
function quiz(k, l, el) {
  const pytania = l.quiz;
  const rysuj = () => {
    el.innerHTML = pytania.map((q, qi) => `<fieldset class="pyt" style="border:0;margin:0;padding-left:0;padding-right:0">
      <legend class="sr">Pytanie ${qi + 1}</legend>
      <div class="tr">${/^<p>/.test(q.prompt) ? q.prompt.replace(/^<p>/, `<p>${qi + 1}. `) : `${qi + 1}. ${q.prompt}`}</div>
      <p class="wsk">${q.multi ? 'Zaznacz wszystkie poprawne odpowiedzi.' : 'Zaznacz jedną odpowiedź.'}</p>
      ${q.choices.map((c, ci) => `<label class="odp"><input type="${q.multi ? 'checkbox' : 'radio'}" name="q${qi}" value="${ci}"><span>${c.text}</span><span class="ozn"></span></label>`).join('')}
      <div class="dlaczego" hidden>${q.why || ''}</div>
    </fieldset>`).join('') + `<p class="wynik" id="wynik" hidden></p><button class="btn" id="sprawdz" type="button">Sprawdź odpowiedzi</button>`;
    $('#sprawdz', el).addEventListener('click', sprawdz);
  };
  const sprawdz = () => {
    let dobrze = 0;
    pytania.forEach((q, qi) => {
      const pola = $$(`input[name="q${qi}"]`, el);
      let ok = true;
      pola.forEach((p, ci) => {
        const wiersz = p.closest('.odp'), poprawna = q.choices[ci].ok;
        p.disabled = true;
        if (poprawna !== p.checked) ok = false;
        if (poprawna) { wiersz.classList.add('dobrze'); $('.ozn', wiersz).textContent = p.checked ? '✓ poprawna' : 'poprawna'; }
        else if (p.checked) { wiersz.classList.add('zle'); $('.ozn', wiersz).textContent = '✗ błędna'; }
      });
      if (ok) dobrze++;
      const w = $$('.dlaczego', el)[qi];
      if (q.why) w.hidden = false;
    });
    const wynik = $('#wynik', el);
    wynik.hidden = false;
    wynik.textContent = `Wynik: ${dobrze} z ${pytania.length}`;
    Postep.quiz(k.slug, l.id, dobrze);
    Postep.ukoncz(k.slug, l.id);
    odswiezZnaki(k, l);
    const b = $('#sprawdz', el);
    b.textContent = 'Spróbuj jeszcze raz';
    b.classList.add('jasny');
    b.removeEventListener('click', sprawdz);
    b.addEventListener('click', () => { rysuj(); el.scrollIntoView({ block: 'start' }); });
  };
  rysuj();
}
