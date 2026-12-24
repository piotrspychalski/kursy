// Postęp na koncie i certyfikat ukończenia (Worker: /api/postep/<kurs>, /api/certyfikat/<kurs>; worker/src/certyfikaty.js).
// Przeglądarka dalej zapisuje wszystko u siebie (Postep, localStorage). Po zalogowaniu do Workera idą tylko zdarzenia:
// wejście do lekcji (serwer liczy czas w lekcji) i ukończona lekcja. Serwer przyjmuje ukończenie dopiero po minimalnym
// czasie w lekcji; gdy za wcześnie, odpowiada „zaMalo” i ta strona ponawia zgłoszenie, jeśli kursant jest wciąż w lekcji.
// Wyniki quizów liczy tylko POST /api/quiz (08-quiz.js, limit prób). Miejsca w filmach zostają w przeglądarce.
// Na stronie kursu: scalenie postępu z kontem (inne urządzenie) i ramka „Certyfikat ukończenia”.
const POSTEP_SERWER = (() => {
  const API = KATALOG.api || (typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://localhost:8787' : null);
  const konto = () => typeof KONTO !== 'undefined' && KONTO.stan() && KONTO.stan().sesja ? KONTO : null;
  // Konto z dostępem do kursu. Bez dostępu serwer odrzuca postęp (403), więc lekcje z podglądu zostają w przeglądarce do czasu zakupu
  const kontoKursu = slug => { const k = konto(); return k && !/^szkic-/.test(slug) && k.maDostep(slug) ? k : null; }; // kurs roboczy właściciela: bez zapisu na koncie
  // Kurs otwarty (EBM 001, AI 001): certyfikat tylko przy płatnym dostępie (Regulamin § 8 ust. 2, worker platnyDostep)
  const otwarty = slug => !dostepKursu(slug);
  const certOtwarty = () => t('Certyfikat za ten kurs jest w każdym płatnym dostępie: w kursie płatnym, Ścieżce EBM, Abonamencie i Pakiecie rocznym.',
    'A certificate for this course comes with any paid access: a paid course, the EBM Path, the Subscription or the Annual Package.');
  const BLEDY = () => ({ kurs_nieukonczony: t('Serwer nie ma jeszcze wszystkich ukończonych lekcji. Odśwież stronę za chwilę.', 'The server does not have all your completed lessons yet. Refresh the page in a moment.'),
    zle_imie: t('Wpisz imię i nazwisko (litery, spacje, łącznik).', 'Enter your first and last name (letters, spaces, hyphen).'), certyfikat_platny: t('Certyfikat jest dostępny przy płatnym dostępie.', 'The certificate is available with paid access.'),
    certyfikat_sprobuj_pozniej: t('Nie możemy teraz sprawdzić warunków Certyfikatu. Spróbuj później. Twój postęp jest zapisany.', 'We cannot check the Certificate conditions right now. Try again later. Your progress is saved.') });
  // Abonament z kodem rabatowym (Regulamin § 7 ust. 3 lit. g): od kiedy certyfikat. b = {od, czekaNaOplate, koniec?} albo {nieznana} z serwera.
  // Godzina przy dacie, bo serwer liczy pełne 56 dni od chwili zakupu
  const dzien = (s, godz) => { const d = new Date(s * 1000), j = t('pl-PL', 'en-GB');
    return d.toLocaleDateString(j, { day: 'numeric', month: 'long', year: 'numeric' }) + (godz ? t(' o ', ' at ') + d.toLocaleTimeString(j, { hour: '2-digit', minute: '2-digit' }) : ''); };
  function tekstBlokady(b, teraz = Date.now() / 1000) {
    if (b.nieznana) return BLEDY().certyfikat_sprobuj_pozniej;
    const zapisany = t('Twój postęp jest zapisany.', 'Your progress is saved.'), od = dzien(b.od, true);
    // Abonament kończy się, zanim warunki mogą być spełnione: kolejnej opłaty nie będzie albo termin wypada po końcu dostępu
    if (b.koniec && (b.czekaNaOplate || b.koniec < b.od)) return t(`Abonament kończy się ${dzien(b.koniec)}, zanim spełnisz warunki Certyfikatu przy Abonamencie z kodem (8 tygodni i opłata za drugi miesiąc). Wydamy go po wznowieniu Abonamentu bez kodu albo po zakupie Kursu. ${zapisany}`,
      `Your Subscription ends on ${dzien(b.koniec)}, before the Certificate conditions for a Subscription bought with a code are met (8 weeks and the payment for the second month). We will issue it after you renew the Subscription without a code or buy the Course. ${zapisany}`);
    const kiedy = b.od <= teraz ? t('Certyfikat odbierzesz po opłacie za drugi miesiąc Abonamentu.', 'You can claim your Certificate after the payment for the second month of the Subscription.')
      : b.czekaNaOplate ? t(`Certyfikat odbierzesz od ${od}, po opłacie za drugi miesiąc Abonamentu.`, `You can claim your Certificate from ${od}, after the payment for the second month of the Subscription.`)
        : t(`Certyfikat odbierzesz od ${od}.`, `You can claim your Certificate from ${od}.`);
    return `${kiedy} ${b.koniec ? t(`Ostatni dzień odbioru: ${dzien(b.koniec)}, bo wtedy kończy się Abonament. `, `Last day to claim it: ${dzien(b.koniec)}, when your Subscription ends. `) : ''}${zapisany}`;
  }

  // Kolejka zdarzeń do wysłania: kurs → {ukonczone}; wysyłka po chwili ciszy, ponowienie przy błędzie sieci
  const kolejka = {};
  let zegar = null;
  function dodaj(slug, f) {
    if (!API || !kontoKursu(slug)) return;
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
    const kt = kontoKursu(k.slug);
    if (!API || !kt) { biezaca = null; return; }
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
    const kt = kontoKursu(k.slug);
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
      box.innerHTML = `<h2>${t('Certyfikat ukończenia', 'Certificate of completion')}</h2><p>${t('Kurs ukończony. Certyfikat nr', 'Course completed. Certificate no.')} <b class="c-nr">${esc(d.certyfikat)}</b>${d.imie ? ` ${t('dla', 'for')}: ${esc(d.imie)}` : ''}.</p>
        <p><a class="btn" href="${adresCert(d.certyfikat)}">${t('Zobacz i pobierz PDF', 'View and download PDF')}</a></p>`;
    } else if (!d.uprawniony) {
      box.innerHTML = `<h2>${t('Certyfikat ukończenia', 'Certificate of completion')}</h2><p>${t(`Postęp zapisuje się na Twoim koncie (ukończone ${d.ukonczonych}/${d.lekcji}).`, `Your progress is saved to your account (completed ${d.ukonczonych}/${d.lekcji}).`)} ${certOtwarty()}</p>`;
    } else if (d.ukonczony && d.blokada) {
      box.innerHTML = `<h2>${t('Certyfikat ukończenia', 'Certificate of completion')}</h2><p>${t('Gratulacje, kurs ukończony.', 'Congratulations, you have completed the course.')} ${tekstBlokady(d.blokada)}</p>`;
    } else if (d.ukonczony) {
      box.innerHTML = `<h2>${t('Certyfikat ukończenia', 'Certificate of completion')}</h2><p>${t('Gratulacje, kurs ukończony. Wpisz imię i nazwisko tak, jak mają być na certyfikacie. Sprawdź pisownię: później zmiana jest możliwa tylko przez info@houseofebm.com.', 'Congratulations, you have completed the course. Enter your name exactly as it should appear on the certificate. Check the spelling: later changes are only possible via info@houseofebm.com.')}</p>
        <form class="k-wiersz c-form"><input name="imie" autocomplete="name" required minlength="3" maxlength="80" placeholder="${t('Imię i nazwisko', 'First and last name')}" value="${esc(d.imie || '')}" aria-label="${t('Imię i nazwisko na certyfikacie', 'Name on the certificate')}"><button class="btn" type="submit">${t('Wystaw certyfikat', 'Issue certificate')}</button></form>
        <p class="k-info" role="status" hidden></p>`;
      const f = $('form', box), info = $('.k-info', box);
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const b = $('button', f); b.disabled = true;
        const { status, d: r } = await KONTO.api('POST', `/api/certyfikat/${k.slug}`, { imie: f.imie.value });
        b.disabled = false;
        if (status === 200) { location.href = adresCert(r.nr); return; }
        info.hidden = false; info.textContent = (r && r.blad === 'certyfikat_za_wczesnie' && tekstBlokady(r)) || BLEDY()[r && r.blad] || t('Nie udało się wystawić certyfikatu. Spróbuj ponownie albo napisz na info@houseofebm.com.', 'Could not issue the certificate. Try again or write to info@houseofebm.com.');
      });
    } else {
      const q = d.quizyDoZaliczenia || [], blok = d.zablokowane || [], linki = ids => ids.map(id => `<a href="#/${k.slug}/${esc(id)}">${esc(tytul(id))}</a>`).join(', ');
      // Ukończone w tej przeglądarce, ale nie na koncie (przed zalogowaniem albo za krótko w lekcji)
      const lok = Postep.wczytaj(k.slug).done.filter(id => !(d.done || []).includes(id) && !q.includes(id));
      const zQuizem = Object.keys(d.quiz || {}).length || q.length, proc = Math.round(d.prog * 100), prob = d.limitProb || 3;
      box.innerHTML = `<h2>${t('Certyfikat ukończenia', 'Certificate of completion')}</h2><p>${t(`Certyfikat wystawisz po ukończeniu wszystkich lekcji${zQuizem ? ` i zaliczeniu każdego quizu (co najmniej ${proc}% poprawnych odpowiedzi, najwyżej ${prob} próby na quiz)` : ''}. Na koncie: ukończone ${d.ukonczonych}/${d.lekcji}.`,
          `You can issue the certificate after completing all lessons${zQuizem ? ` and passing every quiz (at least ${proc}% correct answers, at most ${prob} attempts per quiz)` : ''}. On your account: completed ${d.ukonczonych}/${d.lekcji}.`)}</p>
        ${q.filter(id => !blok.includes(id)).length ? `<p>${t('Quizy do zaliczenia', 'Quizzes to pass')}: ${linki(q.filter(id => !blok.includes(id)))}.</p>` : ''}
        ${blok.length ? `<p>${t(`Quizy zablokowane po wykorzystaniu prób: ${linki(blok)}. Możesz poprosić o odblokowanie każdego z nich (3 nowe próby): napisz na info@houseofebm.com. Pierwsze odblokowanie przysługuje zawsze (<a href="../regulamin/#certyfikat">Regulamin, § 8</a>).`,
          `Quizzes locked after all attempts were used: ${linki(blok)}. You can ask to unlock each of them (3 new attempts): write to info@houseofebm.com. The first unlock is always granted (<a href="../terms/#certyfikat">Terms of Service, § 8</a>).`)}</p>` : ''}
        ${lok.length ? `<p>${t(`Ukończone w tej przeglądarce, ale jeszcze niepotwierdzone na koncie (${lok.length}): ${lok.length <= 12 ? linki(lok) : linki(lok.slice(0, 12)) + ' i inne'}. Lekcja liczy się do certyfikatu, gdy po zalogowaniu obejrzysz w niej film albo przeczytasz tekst; potwierdzenie przyjdzie samo.`,
          `Completed in this browser but not yet confirmed on your account (${lok.length}): ${lok.length <= 12 ? linki(lok) : linki(lok.slice(0, 12)) + ' and others'}. A lesson counts towards the certificate once you watch its video or read its text while signed in; the confirmation will follow automatically.`)}</p>` : ''}
        ${d.blokada && !d.blokada.nieznana ? `<p>${tekstBlokady(d.blokada)}</p>` : ''}`;
    }
    const cel = $('.start', app);
    cel ? cel.after(box) : app.firstElementChild.appendChild(box);
  }

  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return { polacz, kolejka, scal, tekstBlokady };
  // Bez logowania: zachęta do konta (certyfikat i postęp na każdym urządzeniu). Baner na stronie kursu można zamknąć
  // i nie wraca do końca sesji karty; w lekcji krótka uwaga pod „Lekcja ukończona”, widoczna po ukończeniu.
  const ZAMKNIETY = 'hoebm-baner-konto';
  const wylogowany = () => API && typeof KONTO !== 'undefined' && KONTO.otworz && !konto();
  function baner(k) {
    let zamk = null; try { zamk = sessionStorage.getItem(ZAMKNIETY); } catch (e) { /* tryb prywatny */ }
    if (zamk || $('.k-zakup', app)) return; // ramka zakupu/logowania z 09b już prosi o zalogowanie
    const b = document.createElement('aside');
    b.className = 'c-baner'; b.setAttribute('role', 'note');
    b.innerHTML = (otwarty(k.slug)
      ? `<p>${t('<b>Załóż bezpłatne konto, a postęp zapisze się na każdym urządzeniu.</b> Bez konta zostaje tylko w tej przeglądarce.', '<b>Create a free account and your progress will be saved on every device.</b> Without an account it stays only in this browser.')} ${certOtwarty()}</p>`
      : `<p>${t('<b>Chcesz certyfikat i postęp na każdym urządzeniu? Załóż bezpłatne konto.</b> Bez konta postęp zostaje tylko w tej przeglądarce, a quizy i lekcje nie liczą się do certyfikatu.', '<b>Want a certificate and your progress on every device? Create a free account.</b> Without an account your progress stays only in this browser, and quizzes and lessons do not count towards the certificate.')}</p>`) + `
      <p><button type="button" class="btn" data-konto>${t('Załóż konto / Zaloguj się', 'Create account / Sign in')}</button> <button type="button" class="link" data-zamknij>${t('Nie teraz', 'Not now')}</button></p>`;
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
      ? t('Postęp zapisuje się tylko w tej przeglądarce. <button type="button" class="link">Załóż bezpłatne konto albo zaloguj się</button>, żeby mieć go na każdym urządzeniu.',
        'Your progress is saved only in this browser. <button type="button" class="link">Create a free account or sign in</button> to have it on every device.')
      : t('Postęp zapisuje się tylko w tej przeglądarce i nie liczy się do certyfikatu. <button type="button" class="link">Załóż konto albo zaloguj się</button>',
        'Your progress is saved only in this browser and does not count towards the certificate. <button type="button" class="link">Create an account or sign in</button>');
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
    if (zamknieta(k, l)) biezaca = null; else wejscie(k, l);
  };
  const css = document.createElement('style');
  css.textContent = `.c-cert{border:1px solid var(--hair);background:var(--sheet,#FAF9F9);padding:16px 20px;margin:22px 0}
  .c-cert h2{margin-top:0}.c-cert .c-nr{font-family:var(--mono,monospace);letter-spacing:.02em}
  .c-baner{border:1px solid var(--hair);background:var(--sheet,#FAF9F9);padding:14px 20px;margin:22px 0}.c-baner p{margin:0 0 8px}.c-baner p:last-child{margin:0}
  .c-uwaga[hidden]{display:none}.c-uwaga{margin:4px 0 0;font:400 13px var(--sans);color:var(--muted)}.c-uwaga .link{font:inherit}`;
  document.head.appendChild(css);
  return { polacz, kolejka, scal, tekstBlokady };
})();
