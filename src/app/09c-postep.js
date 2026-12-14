// Postęp na koncie i certyfikat ukończenia (Worker: /api/postep/<kurs>, /api/certyfikat/<kurs>; worker/src/certyfikaty.js).
// Przeglądarka dalej zapisuje wszystko u siebie (Postep, localStorage). Po zalogowaniu do Workera idą tylko zdarzenia:
// wejście do lekcji (serwer liczy czas w lekcji) i ukończona lekcja. Serwer przyjmuje ukończenie dopiero po minimalnym
// czasie w lekcji; gdy za wcześnie, odpowiada „zaMalo” i ta strona ponawia zgłoszenie, jeśli kursant jest wciąż w lekcji.
// Wyniki quizów liczy tylko POST /api/quiz (08-quiz.js, limit prób). Miejsca w filmach zostają w przeglądarce.
// Na stronie kursu: scalenie postępu z kontem (inne urządzenie) i ramka „Certyfikat ukończenia”.
const POSTEP_SERWER = (() => {
  const API = KATALOG.api || (typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://localhost:8787' : null);
  const konto = () => typeof KONTO !== 'undefined' && KONTO.stan() && KONTO.stan().sesja ? KONTO : null;
  // Kurs otwarty (EBM 001, AI 001): certyfikat tylko przy płatnym dostępie (Regulamin § 8 ust. 2, worker platnyDostep)
  const otwarty = slug => !(KATALOG.kursy.find(x => x.slug === slug) || {}).dostep;
  const CERT_OTWARTY = 'Certyfikat za ten kurs jest w każdym płatnym dostępie: w kursie płatnym, Ścieżce EBM, Abonamencie i Pakiecie rocznym.';
  const BLEDY = { kurs_nieukonczony: 'Serwer nie ma jeszcze wszystkich ukończonych lekcji. Odśwież stronę za chwilę.',
    zle_imie: 'Wpisz imię i nazwisko (litery, spacje, łącznik).', certyfikat_platny: 'Certyfikat jest dostępny przy płatnym dostępie.' };

  // Kolejka zdarzeń do wysłania: kurs → {ukonczone}; wysyłka po chwili ciszy, ponowienie przy błędzie sieci
  const kolejka = {};
  let zegar = null;
  function dodaj(slug, f) {
    if (!API || !konto()) return;
    f(kolejka[slug] = kolejka[slug] || { ukonczone: [] });
    clearTimeout(zegar); zegar = setTimeout(wyslij, 800);
  }
  // Bieżąca lekcja (po zgłoszeniu wejścia): ponowienie ukończenia, gdy serwer odpowie, że za wcześnie
  let biezaca = null, zegarPonow = null;
  function ponow(slug, id, s) {
    if (!biezaca || biezaca.slug !== slug || biezaca.id !== id) return;
    const tu = biezaca;
    clearTimeout(zegarPonow);
    zegarPonow = setTimeout(() => { if (biezaca === tu && location.hash === tu.hash) dodaj(slug, q => q.ukonczone.push(id)); }, (s + 2) * 1000);
  }
  const poOdpowiedzi = (slug, d) => { for (const [id, s] of Object.entries((d && d.zaMalo) || {})) ponow(slug, id, s); };
  async function wyslij() {
    for (const slug of Object.keys(kolejka)) {
      const q = kolejka[slug]; delete kolejka[slug];
      const k = konto(); if (!k) return;
      const { status, d } = await k.api('POST', `/api/postep/${slug}`, { ukonczone: q.ukonczone });
      if (status === 0 || status >= 500) { dodaj(slug, x => { x.ukonczone.push(...q.ukonczone); }); return; }
      if (status === 200) poOdpowiedzi(slug, d);
    }
  }
  // Wejście do lekcji: najpierw zaległe zgłoszenia (zamykają czas poprzedniej lekcji), potem start tej. Lekcja ukończona
  // w przeglądarce, a nie na koncie (np. przed zalogowaniem): zgłoszenie wraca po brakującym czasie w lekcji.
  async function wejscie(k, l) {
    const kt = konto();
    if (!API || !kt) return;
    biezaca = { slug: k.slug, id: l.id, hash: location.hash };
    clearTimeout(zegarPonow);
    if (Object.keys(kolejka).length) { clearTimeout(zegar); await wyslij(); }
    const { status, d } = await kt.api('POST', `/api/postep/${k.slug}`, { start: l.id });
    if (status !== 200 || !d.lekcja || d.lekcja.ukonczona) return;
    if (Postep.wczytaj(k.slug).done.includes(l.id)) ponow(k.slug, l.id, d.lekcja.brakuje);
  }
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && Object.keys(kolejka).length) wyslij(); });

  // Hak na zapis w przeglądarce: nowo ukończona lekcja idzie na konto (wynik quizu zapisuje już POST /api/quiz)
  const ukoncz = Postep.ukoncz.bind(Postep);
  Postep.ukoncz = (slug, id) => {
    const nowa = !Postep.wczytaj(slug).done.includes(id), p = ukoncz(slug, id);
    if (nowa) dodaj(slug, q => q.ukonczone.push(id));
    return p;
  };
  // Scalenie: suma ukończonych lekcji, najlepszy wynik quizu. Zwraca, co zmienić lokalnie i co dosłać na serwer.
  function polacz(lok, ser) {
    const p = { ...lok, done: [...lok.done], quiz: { ...lok.quiz } };
    let zmiana = false;
    for (const id of ser.done || []) if (!p.done.includes(id)) { p.done.push(id); zmiana = true; }
    for (const [id, w] of Object.entries(ser.quiz || {})) if (!(p.quiz[id] >= w)) { p.quiz[id] = w; zmiana = true; }
    const naSerwer = lok.done.filter(id => !(ser.done || []).includes(id));
    return { p, zmiana, naSerwer };
  }
  async function scal(k) {
    const kt = konto();
    if (!API || !kt) return null;
    let { status, d } = await kt.api('GET', `/api/postep/${k.slug}`);
    if (status !== 200) return null;
    const { p, zmiana, naSerwer } = polacz(Postep.wczytaj(k.slug), d);
    if (zmiana) Postep.zapisz(k.slug, p);
    // Lekcje ukończone tylko w przeglądarce: serwer przyjmie te, w których po zalogowaniu spędzono dość czasu
    if (naSerwer.length) {
      const r = await kt.api('POST', `/api/postep/${k.slug}`, { ukonczone: naSerwer });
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
      box.innerHTML = `<h2>Certyfikat ukończenia</h2><p>Postęp zapisuje się na Twoim koncie (ukończone ${d.ukonczonych}/${d.lekcji}). ${CERT_OTWARTY}</p>`;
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
      const q = d.quizyDoZaliczenia || [], blok = d.zablokowane || [], linki = ids => ids.map(id => `<a href="#/${k.slug}/${esc(id)}">${esc(tytul(id))}</a>`).join(', ');
      // Ukończone w tej przeglądarce, ale nie na koncie (przed zalogowaniem albo za krótko w lekcji)
      const lok = Postep.wczytaj(k.slug).done.filter(id => !(d.done || []).includes(id) && !q.includes(id));
      box.innerHTML = `<h2>Certyfikat ukończenia</h2><p>Certyfikat wystawisz po ukończeniu wszystkich lekcji${Object.keys(d.quiz || {}).length || q.length ? ` i zaliczeniu każdego quizu (co najmniej ${Math.round(d.prog * 100)}% poprawnych odpowiedzi, najwyżej ${d.limitProb || 3} próby na quiz)` : ''}. Na koncie: ukończone ${d.ukonczonych}/${d.lekcji}.</p>
        ${q.filter(id => !blok.includes(id)).length ? `<p>Quizy do zaliczenia: ${linki(q.filter(id => !blok.includes(id)))}.</p>` : ''}
        ${blok.length ? `<p>Quizy zablokowane po wykorzystaniu prób: ${linki(blok)}. Możesz poprosić o odblokowanie każdego z nich (3 nowe próby): napisz na info@houseofebm.com. Pierwsze odblokowanie przysługuje zawsze (<a href="../regulamin/#certyfikat">Regulamin, § 8</a>).</p>` : ''}
        ${lok.length ? `<p>Ukończone w tej przeglądarce, ale jeszcze niepotwierdzone na koncie (${lok.length}): ${lok.length <= 12 ? linki(lok) : linki(lok.slice(0, 12)) + ' i inne'}. Lekcja liczy się do certyfikatu, gdy po zalogowaniu obejrzysz w niej film albo przeczytasz tekst; potwierdzenie przyjdzie samo.</p>` : ''}`;
    }
    const cel = $('.start', app);
    cel ? cel.after(box) : app.firstElementChild.appendChild(box);
  }

  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return { polacz, kolejka, scal };
  // Bez logowania: zachęta do konta (certyfikat i postęp na każdym urządzeniu). Baner na stronie kursu można zamknąć
  // i nie wraca do końca sesji karty; w lekcji krótka uwaga pod „Lekcja ukończona”, widoczna po ukończeniu.
  const ZACHETA = 'Chcesz certyfikat i postęp na każdym urządzeniu? Załóż bezpłatne konto.', ZAMKNIETY = 'hoebm-baner-konto';
  const wylogowany = () => API && typeof KONTO !== 'undefined' && KONTO.otworz && !konto();
  function baner(k) {
    let zamk = null; try { zamk = sessionStorage.getItem(ZAMKNIETY); } catch (e) { /* tryb prywatny */ }
    if (zamk || $('.k-zakup', app)) return; // ramka zakupu/logowania z 09b już prosi o zalogowanie
    const b = document.createElement('aside');
    b.className = 'c-baner'; b.setAttribute('role', 'note');
    b.innerHTML = (otwarty(k.slug)
      ? `<p><b>Załóż bezpłatne konto, a postęp zapisze się na każdym urządzeniu.</b> Bez konta zostaje tylko w tej przeglądarce. ${CERT_OTWARTY}</p>`
      : `<p><b>${ZACHETA}</b> Bez konta postęp zostaje tylko w tej przeglądarce, a quizy i lekcje nie liczą się do certyfikatu.</p>`) + `
      <p><button type="button" class="btn" data-konto>Załóż konto / Zaloguj się</button> <button type="button" class="link" data-zamknij>Nie teraz</button></p>`;
    $('[data-konto]', b).addEventListener('click', () => KONTO.otworz());
    $('[data-zamknij]', b).addEventListener('click', () => { try { sessionStorage.setItem(ZAMKNIETY, '1'); } catch (e) { /* tryb prywatny */ } b.remove(); });
    const cel = $('.start', app);
    cel ? cel.after(b) : app.firstElementChild.appendChild(b);
  }
  function uwagaWLekcji(k) {
    const u = $('#ukonczona', app);
    if (!u || $('.c-uwaga', u.parentNode)) return;
    const p = document.createElement('p');
    p.className = 'c-uwaga';
    p.innerHTML = otwarty(k.slug)
      ? `Postęp zapisuje się tylko w tej przeglądarce. <button type="button" class="link">Załóż bezpłatne konto albo zaloguj się</button>, żeby mieć go na każdym urządzeniu.`
      : `Postęp zapisuje się tylko w tej przeglądarce i nie liczy się do certyfikatu. <button type="button" class="link">Załóż konto albo zaloguj się</button>`;
    $('button', p).addEventListener('click', () => KONTO.otworz());
    // Widoczna tylko razem z „Lekcja ukończona” (06-lekcja.js przełącza hidden przy zmianie postępu)
    const zgodnie = () => { p.hidden = u.hidden; };
    zgodnie();
    if (typeof MutationObserver === 'function') new MutationObserver(zgodnie).observe(u, { attributes: true, attributeFilter: ['hidden'] });
    u.after(p);
  }
  const stronaKursuBez = stronaKursu;
  stronaKursu = function (k) {
    biezaca = null;
    stronaKursuBez(k);
    if (wylogowany()) return baner(k);
    if (!API || !konto()) return;
    const tu = location.hash;
    scal(k).then(w => {
      if (!w || location.hash !== tu) return;
      if (w.zmiana) stronaKursuBez(k); // postęp z innego urządzenia: przerysuj znaczniki
      ramka(k, w.d);
    });
  };
  // Wejście do lekcji zgłaszane na konto (czas w lekcji liczy serwer); lekcja() z 06-lekcja.js bez zmian
  const lekcjaBez = lekcja;
  lekcja = function (k, l) {
    lekcjaBez(k, l);
    if (wylogowany() && !zamknieta(k, l)) uwagaWLekcji(k);
    if (!API || !konto() || zamknieta(k, l)) { biezaca = null; return; }
    wejscie(k, l);
  };
  const css = document.createElement('style');
  css.textContent = `.c-cert{border:1px solid var(--hair);background:var(--sheet,#FAF9F9);padding:16px 20px;margin:22px 0}
  .c-cert h2{margin-top:0}.c-cert .c-nr{font-family:var(--mono,monospace);letter-spacing:.02em}
  .c-baner{border:1px solid var(--hair);background:var(--sheet,#FAF9F9);padding:14px 20px;margin:22px 0}.c-baner p{margin:0 0 8px}.c-baner p:last-child{margin:0}
  .c-uwaga[hidden]{display:none}.c-uwaga{margin:4px 0 0;font:400 13px var(--sans);color:var(--muted)}.c-uwaga .link{font:inherit}`;
  document.head.appendChild(css);
  return { polacz, kolejka, scal };
})();
