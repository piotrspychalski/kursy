// Postęp na koncie i certyfikat ukończenia (Worker: /api/postep/<kurs>, /api/certyfikat/<kurs>; worker/src/certyfikaty.js).
// Przeglądarka dalej zapisuje wszystko u siebie (Postep, localStorage). Po zalogowaniu do Workera idą tylko zdarzenia:
// ukończona lekcja i odpowiedzi z quizu (wynik liczy serwer). Miejsca w filmach zostają w przeglądarce.
// Na stronie kursu: scalenie postępu z kontem (inne urządzenie) i ramka „Certyfikat ukończenia”.
const POSTEP_SERWER = (() => {
  const API = KATALOG.api || (typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://localhost:8787' : null);
  const konto = () => typeof KONTO !== 'undefined' && KONTO.stan() && KONTO.stan().sesja ? KONTO : null;
  const BLEDY = { kurs_nieukonczony: 'Serwer nie ma jeszcze wszystkich ukończonych lekcji. Odśwież stronę za chwilę.',
    zle_imie: 'Wpisz imię i nazwisko (litery, spacje, łącznik).', certyfikat_platny: 'Certyfikat jest dostępny przy płatnym dostępie.' };

  // Kolejka zdarzeń do wysłania: kurs → {ukonczone, quizy}; wysyłka po chwili ciszy, ponowienie przy błędzie sieci
  const kolejka = {};
  let zegar = null;
  function dodaj(slug, f) {
    if (!API || !konto()) return;
    f(kolejka[slug] = kolejka[slug] || { ukonczone: [], quizy: {} });
    clearTimeout(zegar); zegar = setTimeout(wyslij, 800);
  }
  async function wyslij() {
    for (const slug of Object.keys(kolejka)) {
      const q = kolejka[slug]; delete kolejka[slug];
      const k = konto(); if (!k) return;
      const { status } = await k.api('POST', `/api/postep/${slug}`, { ukonczone: q.ukonczone, quizy: q.quizy });
      if (status === 0 || status >= 500) { dodaj(slug, x => { x.ukonczone.push(...q.ukonczone); x.quizy = { ...q.quizy, ...x.quizy }; }); return; }
    }
  }
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && Object.keys(kolejka).length) wyslij(); });

  // Haki na zapis w przeglądarce: nowo ukończona lekcja; quiz z odpowiedziami (08-quiz.js podaje je jako 4. argument)
  const ukoncz = Postep.ukoncz.bind(Postep), zapiszQuiz = Postep.quiz.bind(Postep);
  Postep.ukoncz = (slug, id) => {
    const nowa = !Postep.wczytaj(slug).done.includes(id), p = ukoncz(slug, id);
    if (nowa) dodaj(slug, q => q.ukonczone.push(id));
    return p;
  };
  // Odpowiedzi najlepszego podejścia zostają też w przeglądarce (p.odp), żeby dosłać je po zalogowaniu: wynik quizu
  // na koncie liczy serwer z odpowiedzi, sam wynik z przeglądarki mu nie wystarcza.
  Postep.quiz = (slug, id, wynik, odp) => {
    const przed = Postep.wczytaj(slug).quiz[id];
    let p = zapiszQuiz(slug, id, wynik);
    if (Array.isArray(odp)) {
      if (przed == null || wynik >= przed) p = Postep.zmien(slug, x => { x.odp = { ...(x.odp || {}), [id]: odp }; });
      dodaj(slug, q => { q.quizy[id] = odp; });
    }
    return p;
  };

  // Scalenie: suma ukończonych lekcji, najlepszy wynik quizu. Zwraca, co zmienić lokalnie i co dosłać na serwer.
  function polacz(lok, ser) {
    const p = { ...lok, done: [...lok.done], quiz: { ...lok.quiz } };
    let zmiana = false;
    for (const id of ser.done || []) if (!p.done.includes(id)) { p.done.push(id); zmiana = true; }
    for (const [id, w] of Object.entries(ser.quiz || {})) if (!(p.quiz[id] >= w)) { p.quiz[id] = w; zmiana = true; }
    const naSerwer = lok.done.filter(id => !(ser.done || []).includes(id));
    // Quizy zdane lepiej w przeglądarce (np. przed zalogowaniem): dosłać zapisane odpowiedzi
    const quizyNaSerwer = {};
    for (const [id, odp] of Object.entries(lok.odp || {}))
      if (Array.isArray(odp) && lok.quiz[id] != null && !((ser.quiz || {})[id] >= lok.quiz[id])) quizyNaSerwer[id] = odp;
    return { p, zmiana, naSerwer, quizyNaSerwer };
  }
  async function scal(k) {
    const kt = konto();
    if (!API || !kt) return null;
    let { status, d } = await kt.api('GET', `/api/postep/${k.slug}`);
    if (status !== 200) return null;
    const { p, zmiana, naSerwer, quizyNaSerwer } = polacz(Postep.wczytaj(k.slug), d);
    if (zmiana) Postep.zapisz(k.slug, p);
    if (naSerwer.length || Object.keys(quizyNaSerwer).length) {
      let r = await kt.api('POST', `/api/postep/${k.slug}`, { ukonczone: naSerwer, quizy: quizyNaSerwer });
      // Odpowiedzi do quizu, który od tamtej pory się zmienił: serwer odrzuca całość, więc wyślij same lekcje i zapomnij je
      if (r.status === 400 && r.d && r.d.blad === 'zle_odpowiedzi') {
        Postep.zmien(k.slug, x => { delete x.odp; });
        r = naSerwer.length ? await kt.api('POST', `/api/postep/${k.slug}`, { ukonczone: naSerwer }) : r;
      }
      if (r.status === 200) d = r.d;
    }
    return { d, zmiana };
  }

  // Ramka na stronie kursu: postęp na koncie, quizy do zaliczenia, wystawienie certyfikatu albo link do niego
  const adresCert = nr => `../certyfikat/?nr=${encodeURIComponent(nr)}`;
  function ramka(k, d) {
    const box = document.createElement('section');
    box.className = 'c-cert';
    const tytul = id => (k.lekcje.find(l => l.id === id) || { title: id }).title;
    if (d.certyfikat) {
      box.innerHTML = `<h2>Certyfikat ukończenia</h2><p>Kurs ukończony. Certyfikat nr <b class="c-nr">${esc(d.certyfikat)}</b>${d.imie ? ` dla: ${esc(d.imie)}` : ''}.</p>
        <p><a class="btn" href="${adresCert(d.certyfikat)}">Zobacz i pobierz PDF</a></p>`;
    } else if (!d.uprawniony) {
      box.innerHTML = `<h2>Certyfikat ukończenia</h2><p>Postęp zapisuje się na Twoim koncie (ukończone ${d.ukonczonych}/${d.lekcji}). Certyfikat ukończenia tego kursu dostają osoby z płatnym dostępem: kupionym kursem albo pakietem wszystkich kursów.</p>`;
    } else if (d.ukonczony) {
      box.innerHTML = `<h2>Certyfikat ukończenia</h2><p>Gratulacje, kurs ukończony. Wpisz imię i nazwisko tak, jak mają być na certyfikacie. Sprawdź pisownię: później zmiana jest możliwa tylko przez info@houseofebm.com.</p>
        <form class="k-wiersz c-form"><input name="imie" autocomplete="name" required minlength="3" maxlength="80" placeholder="Imię i nazwisko" value="${esc(d.imie || '')}" aria-label="Imię i nazwisko na certyfikacie"><button class="btn" type="submit">Wystaw certyfikat</button></form>
        <p class="k-info" role="status" hidden></p>`;
      const f = $('form', box), info = $('.k-info', box);
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const b = $('button', f); b.disabled = true;
        const { status, d: r } = await KONTO.api('POST', `/api/certyfikat/${k.slug}`, { imie: f.imie.value });
        b.disabled = false;
        if (status === 200) { location.href = adresCert(r.nr); return; }
        info.hidden = false; info.textContent = BLEDY[r && r.blad] || 'Nie udało się wystawić certyfikatu. Spróbuj ponownie albo napisz na info@houseofebm.com.';
      });
    } else {
      const q = d.quizyDoZaliczenia || [];
      box.innerHTML = `<h2>Certyfikat ukończenia</h2><p>Certyfikat wystawisz po ukończeniu wszystkich lekcji${Object.keys(d.quiz || {}).length || q.length ? ` i zaliczeniu każdego quizu (co najmniej ${Math.round(d.prog * 100)}% poprawnych odpowiedzi)` : ''}. Na koncie: ukończone ${d.ukonczonych}/${d.lekcji}.</p>
        ${q.length ? `<p>Quizy do zaliczenia: ${q.map(id => `<a href="#/${k.slug}/${esc(id)}">${esc(tytul(id))}</a>`).join(', ')}.</p>` : ''}`;
    }
    const cel = $('.start', app);
    cel ? cel.after(box) : app.firstElementChild.appendChild(box);
  }

  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return { polacz, kolejka, scal };
  const stronaKursuBez = stronaKursu;
  stronaKursu = function (k) {
    stronaKursuBez(k);
    if (!API || !konto()) return;
    const tu = location.hash;
    scal(k).then(w => {
      if (!w || location.hash !== tu) return;
      if (w.zmiana) stronaKursuBez(k); // postęp z innego urządzenia: przerysuj znaczniki
      ramka(k, w.d);
    });
  };
  const css = document.createElement('style');
  css.textContent = `.c-cert{border:1px solid var(--hair);background:var(--sheet,#FAF9F9);padding:16px 20px;margin:22px 0}
  .c-cert h2{margin-top:0}.c-cert .c-nr{font-family:var(--mono,monospace);letter-spacing:.02em}`;
  document.head.appendChild(css);
  return { polacz, kolejka, scal };
})();
