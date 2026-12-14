// Konto i płatności (Worker „kursy-dostep”, KATALOG.api): logowanie linkiem z e-maila albo przez Google (wymagane
// „Akceptuję Regulamin”, jedna dobrowolna zgoda na newsletter; skrypt Google dopiero po kliknięciu), kursy darmowe po
// zalogowaniu, zakup w Stripe Checkout (wybór opcji → „Przejdź do płatności”) po żądaniu dostępu przed upływem 14 dni
// i akceptacji Regulaminu, odstąpienie od umowy i usunięcie konta w Koncie, dociąganie zamkniętej treści.
// Haki odtwarzacza: KONTO.blokada(el, k, l) w zablokowanej lekcji, KURSY.wez (dociąga treść), trasa() po zmianie konta.
// Sesja (podpisany token) w localStorage; postęp nauki dalej tylko w przeglądarce.
const KONTO = (() => {
  const API = KATALOG.api || (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://localhost:8787' : null);
  const KLUCZ = 'hoebm-kursy:konto';
  const zl = (gr, waluta) => `${(gr / 100).toLocaleString('pl-PL', { minimumFractionDigits: gr % 100 ? 2 : 0, maximumFractionDigits: 2 })} ${!waluta || waluta === 'pln' ? 'zł' : waluta.toUpperCase()}`;
  const OKRES = { month: 'mies.', year: 'rok' };
  const BLEDY = { brak_regulaminu: 'Zaznacz pole „Akceptuję Regulamin”.', nie_mozna_odstapic: 'Od tego zakupu nie można już odstąpić w Koncie. Napisz na info@houseofebm.com.', sprzedaz_wkrotce: 'Sprzedaż kursów ruszy w ciągu kilku dni. Napisz na info@houseofebm.com, jeśli chcesz kupić wcześniej.', za_duzo: 'Wysłaliśmy już kilka linków. Sprawdź skrzynkę (także spam) albo spróbuj za godzinę.', zly_email: 'Sprawdź adres e-mail.',
    link_niewazny: 'Link logowania wygasł albo był już nieważny. Poproś o nowy.', google: 'Nie udało się zalogować przez Google.',
    brak_zgody_14: 'Zaznacz pole o rozpoczęciu dostępu przed upływem 14 dni.', nieoplacone: 'Płatność nie została jeszcze potwierdzona. Jeśli pieniądze zeszły z konta, odśwież stronę za minutę.', stara_sesja: 'Zaloguj się adresem e-mail użytym przy zakupie.',
    kod_nieznany: 'Nie ma takiego kodu albo już nie działa.', kod_wygasl: 'Ten kod już wygasł.', kod_wyczerpany: 'Limit użyć tego kodu się wyczerpał.', kod_nie_dotyczy: 'Ten kod nie dotyczy wybranej opcji.', kod_ponizej_minimum: 'Tego kodu nie można użyć przy tej opcji.',
    kod_wymaga_logowania: 'Kod daje bezpłatny dostęp do konta: najpierw się zaloguj (przycisk konta u góry strony).', kod_uzyty: 'Ten kod został już użyty na Twoim koncie dla tej opcji.' };

  let stan = (() => { try { return JSON.parse(localStorage.getItem(KLUCZ)); } catch (e) { return null; } })();
  const zapisz = s => { stan = s; try { s ? localStorage.setItem(KLUCZ, JSON.stringify(s)) : localStorage.removeItem(KLUCZ); } catch (e) { /* tryb prywatny */ } pokazKonto(); };
  let cennik = null;

  async function api(metoda, sciezka, cialo) {
    const h = { 'Content-Type': 'application/json' };
    if (stan && stan.sesja) h.Authorization = 'Bearer ' + stan.sesja;
    let r;
    try { r = await fetch(API + sciezka, { method: metoda, headers: h, body: cialo ? JSON.stringify(cialo) : undefined }); }
    catch (e) { return { status: 0, d: { blad: 'siec' } }; }
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && stan && /^\/api\/(ja|tresc|konto)/.test(sciezka)) zapisz(null); // sesja wygasła
    return { status: r.status, d };
  }
  const wroc = () => ({ wroc: location.origin + location.pathname, hash: location.hash || '#/' });
  const komunikat = d => BLEDY[d && d.blad] || 'Coś poszło nie tak. Spróbuj ponownie albo napisz na info@houseofebm.com.';

  // Dostęp do kursu (KATALOG.kursy[i].dostep): brak = publiczny, „logowanie” = darmowy po zalogowaniu, „platny” = zakup
  const rodzajDostepu = slug => { const k = KATALOG.kursy.find(x => x.slug === slug) || {}; return k.dostep || (k.platny ? 'platny' : null); };
  const platny = slug => rodzajDostepu(slug) === 'platny';
  const zamkniety = slug => !!rodzajDostepu(slug);
  const maDostep = slug => !zamkniety(slug) || !!(stan && (stan.kursy || []).includes(slug));
  // Wersja Regulaminu z Workera (zapisywana przy logowaniu i zakupie); domyślna, gdy cennik się nie wczytał
  const regulamin = async () => ((await pobierzCennik()) || {}).regulamin || '2026-12-13';
  const poleRegulaminu = () => `<label class="k-zgoda"><input type="checkbox" name="regulamin"><span>Akceptuję <a href="../regulamin/" target="_blank" rel="noopener">Regulamin</a> House of EBM.</span></label>`;
  // Zgody przed kasą dla treści cyfrowych (kurs, pakiet, abonament). Na stronie angielskiej wersji kursu teksty od PRAWNE
  // (zgody-en.md, 16.12); link do angielskiego tłumaczenia /terms/ (wiąże wersja polska).
  const zgodyZakupu = () => jezykStrony() === 'en'
    ? `<p class="k-meta">You get access immediately after payment. That is why this purchase requires ticking the box below: once access has started, you can no longer withdraw from the contract (Article 38(1)(13) of the Polish Consumer Rights Act).</p><label class="k-zgoda"><input type="checkbox" name="zgoda14"><span>I request that the supply of digital content begin before the end of the 14-day withdrawal period, and I acknowledge that I lose my right of withdrawal once access has started.</span></label><label class="k-zgoda"><input type="checkbox" name="regulamin"><span>I accept the <a href="../terms/" target="_blank" rel="noopener">Terms of Service</a> (the Polish version is binding).</span></label>`
    : `<p class="k-meta">Dostęp dostajesz od razu po zapłacie. Dlatego zakup wymaga zaznaczenia poniższego pola: po rozpoczęciu dostępu nie możesz odstąpić od umowy (art. 38 ust. 1 pkt 13 ustawy o prawach konsumenta).</p><label class="k-zgoda"><input type="checkbox" name="zgoda14"><span>Żądam rozpoczęcia dostarczania treści cyfrowych przed upływem 14 dni na odstąpienie od umowy i przyjmuję do wiadomości, że z chwilą rozpoczęcia dostępu tracę prawo odstąpienia od umowy.</span></label>${poleRegulaminu()}`;
  const brakPola = pole => { pole.closest('.k-zgoda').classList.add('brak'); pole.focus(); };
  const pobierzCennik = () => cennik || (cennik = API ? api('GET', '/api/produkty').then(r => r.status === 200 ? r.d : null) : Promise.resolve(null));

  // Płatna treść: dopisywana do tych samych obiektów lekcji (KURSY.dane trzyma kurs w pamięci); podpisy filmów i obrazków ważne 6 h
  async function dociagnij(k) {
    if (!API || !stan || !zamkniety(k.slug) || !maDostep(k.slug) || (k._tresc || 0) > Date.now() / 1000 + 600) return k;
    const { status, d } = await api('GET', `/api/tresc/${encodeURIComponent(k.slug)}`);
    if (status !== 200) return k;
    for (const l of k.lekcje) if (d.lekcje[l.id]) Object.assign(l, d.lekcje[l.id]);
    k.media = { ...(k.media || {}), ...d.media };
    k._tresc = d.wygasa;
    return k;
  }
  const wez = KURSY.wez.bind(KURSY);
  KURSY.wez = slug => wez(slug).then(k => dociagnij(k).catch(() => k));

  // zgoda: pole o 14 dniach dla treści cyfrowych (wymagane; null dla samej usługi); zgodaUsl: dobrowolne pole dla konsultacji;
  // reg: wymagane „Akceptuję Regulamin”
  // Język kursu na otwartej stronie (#/ebm-201-en → 'en'): kasa Stripe i nazwy produktów w tym języku
  const jezykStrony = () => { const sl = (location.hash.match(/^#\/([\w-]+)/) || [])[1]; return ((KATALOG.kursy || []).find(k => k.slug === sl) || {}).lang || 'pl'; };
  const nazwaProduktu = x => (jezykStrony() === 'en' && x.nazwa_en) || x.nazwa;
  async function kup(produkt, przycisk, zgoda, zgodaUsl, reg, kod) {
    if (zgoda && !zgoda.checked) return brakPola(zgoda);
    if (reg && !reg.checked) return brakPola(reg);
    if (przycisk) { przycisk.disabled = true; przycisk.dataset.tekst = przycisk.innerHTML; przycisk.textContent = 'Przechodzę do płatności…'; }
    const { status, d } = await api('POST', '/api/kup', { produkt, regulamin: await regulamin(), ...(jezykStrony() === 'en' ? { jezyk: 'en' } : {}), ...(zgoda ? { zgoda14: true } : {}), ...(zgodaUsl && zgodaUsl.checked ? { zgodaUsluga: true } : {}), ...(kod ? { kod } : {}), ...wroc() });
    if (status === 200 && d.url) { location.href = d.url; return; }
    // Kod −100% na kurs albo pakiet: Worker od razu nadaje dostęp, bez kasy Stripe
    if (status === 200 && d.przyznano) { const { ok, przyznano, ...konto } = d; zapisz({ ...stan, ...konto }); pasek('Kod przyjęty: dostęp jest odblokowany. Potwierdzenie przyjdzie e-mailem.'); trasa(); return; }
    if (przycisk) { przycisk.disabled = false; przycisk.innerHTML = przycisk.dataset.tekst; }
    alert(komunikat(d));
  }

  // Wybór opcji zakupu (kafelki, aria-pressed) i jeden przycisk „Przejdź do płatności”, aktywny po zaznaczeniu wymaganych pól
  const dalej = podp => { const en = jezykStrony() === 'en';
    return `<details class="k-kod"><summary>${en ? 'I have a discount code' : 'Mam kod rabatowy'}</summary><p class="k-kod-pole"><input type="text" name="kod" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="32" aria-label="${en ? 'Discount code' : 'Kod rabatowy'}" placeholder="${en ? 'Code' : 'Kod'}"><button type="button" class="btn ghost" data-kod>${en ? 'Apply' : 'Zastosuj'}</button></p><p class="k-meta k-kod-info" role="status" hidden></p></details><p class="k-dalej"><button type="button" class="btn">${en ? 'Go to payment' : 'Przejdź do płatności'}</button></p><p class="k-meta k-podpowiedz">${podp}</p>`; };
  function wyborOpcji(el, wymagane, naDalej) {
    const opcje = $$('[data-kup]', el), b = $('.k-dalej button', el), podp = $('.k-podpowiedz', el);
    if (!opcje.length) { b.parentNode.hidden = podp.hidden = true; return; }
    if (!opcje.some(o => o.getAttribute('aria-pressed') === 'true')) opcje[0].setAttribute('aria-pressed', 'true');
    const wybrana = () => opcje.find(o => o.getAttribute('aria-pressed') === 'true');
    // Kod rabatowy: Worker sprawdza go dla wybranej opcji i podaje cenę po rabacie; zmiana opcji sprawdza kod jeszcze raz
    const pole = $('[name=kod]', el), info = $('.k-kod-info', el);
    let kod = null;
    const tekstDalej = b.textContent, tekstPodp = podp.textContent;
    const cenaPrzed = o => { const c = $('.k-op-cena', o); if (!c.dataset.przed) c.dataset.przed = c.innerHTML; return c; };
    const sprawdzKod = async () => {
      opcje.forEach(o => { const c = cenaPrzed(o); c.innerHTML = c.dataset.przed; });
      kod = null; b.textContent = tekstDalej; podp.textContent = tekstPodp;
      const k = pole.value.trim();
      if (!k) { info.hidden = true; return; }
      const o = wybrana(), { status, d } = await api('POST', '/api/rabat', { kod: k, produkt: o.dataset.kup });
      info.hidden = false;
      if (status !== 200) { info.textContent = komunikat(d); return; }
      kod = d.kod;
      const c = cenaPrzed(o), okres = c.dataset.przed.match(/\s\/\s.*$/);
      c.innerHTML = `<s>${zl(d.przed, d.waluta)}</s> ${zl(d.cena, d.waluta)}${okres ? okres[0] : ''}`;
      const zaDarmo = d.cena === 0 && !d.abonament;
      if (zaDarmo) { b.textContent = 'Odbierz dostęp'; podp.textContent = tekstPodp.replace('przejść do płatności', 'odebrać dostęp'); }
      info.textContent = zaDarmo ? `Kod ${d.kod}: dostęp bez płatności${stan ? '' : ' (wymaga zalogowania)'}.` : `Kod ${d.kod}: ${d.opis}. Rabat odejmie się w kasie Stripe.`;
    };
    $('[data-kod]', el).addEventListener('click', sprawdzKod);
    pole.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sprawdzKod(); } });
    opcje.forEach(o => o.addEventListener('click', () => { opcje.forEach(x => x.setAttribute('aria-pressed', String(x === o))); if (pole.value.trim()) sprawdzKod(); }));
    const stan = () => { const ok = wymagane.every(p => p.checked); b.disabled = !ok; podp.hidden = ok; };
    wymagane.forEach(p => p.addEventListener('change', () => { p.closest('.k-zgoda').classList.remove('brak'); stan(); }));
    b.addEventListener('click', () => naDalej(wybrana().dataset.kup, b, kod));
    stan();
  }

  // Oferta: kurs (bezterminowo), wszystkie kursy (pakiet, np. 12 miesięcy), ewentualnie abonament. Ceny z Workera,
  // cena kursu od razu z KATALOG. Przed kasą wymagane wyraźne żądanie dostępu przed upływem 14 dni (treść cyfrowa).
  function oferta(el, kursSlug) {
    const slug = kursBazowy(kursSlug); // wersja EN kupuje kurs bazowy
    const p = (KATALOG.produkty || {})[slug];
    const rysuj = c => {
      if (c && c.sprzedaz === false) { el.innerHTML = `<p class="k-meta">Sprzedaż kursów ruszy w ciągu kilku dni. Jeśli chcesz kupić wcześniej albo dostać wiadomość o starcie, napisz na <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>. Logowanie, darmowe kursy i lekcje z podglądem działają już teraz.</p>`; return; }
      const lista = c ? c.produkty : p ? [{ id: `kurs:${slug}`, rodzaj: 'kurs', kurs: slug, nazwa: p.nazwa, cena: p.cena, waluta: p.waluta }] : [];
      // Pakiety i abonamenty z listą „kursy” pokazujemy tylko przy kursach, które obejmują (np. Ścieżka EBM)
      const obejmuje = x => !x.kursy || x.kursy.includes(slug);
      const kurs = lista.find(x => x.rodzaj === 'kurs' && x.kurs === slug), pakiety = lista.filter(x => x.rodzaj === 'pakiet' && obejmuje(x));
      const abo = lista.filter(x => x.rodzaj === 'abonament' && obejmuje(x)).sort((a, b) => a.cena - b.cena);
      const ile = x => x.kursy ? `${x.kursy.length} ${x.kursy.length < 5 ? 'kursy' : 'kursów'}` : 'wszystkie kursy';
      const opcja = (x, glowna, nazwa, cena, opis) => `<button type="button" class="k-opcja" aria-pressed="${glowna}" data-kup="${esc(x.id)}"><span class="k-op-nazwa">${nazwa}</span><span class="k-op-cena">${cena}</span><span class="k-op-opis">${opis}</span></button>`;
      // Kolejność: wybór opcji (cennik), potem zgody, potem kod rabatowy i przycisk płatności
      el.innerHTML = `<div class="k-opcje">` +
        (kurs ? opcja(kurs, true, 'Kurs', zl(kurs.cena, kurs.waluta), 'jednorazowo · dostęp bez limitu czasu') : '') +
        pakiety.map(pakiet => opcja(pakiet, false, esc(nazwaProduktu(pakiet)), zl(pakiet.cena, pakiet.waluta), `jednorazowo · ${ile(pakiet)} ${pakiet.dni
          ? `na ${pakiet.dni >= 360 ? `${Math.round(pakiet.dni / 365) * 12} miesięcy` : `${pakiet.dni} dni`}, bez odnawiania` : 'bez limitu czasu'}${pakiet.konsultacje ? ` · w Pakiecie bezpłatnie dodajemy ${pakiet.konsultacje} h konsultacji` : ''}`)).join('') +
        abo.map(a => opcja(a, false, esc(nazwaProduktu(a)), `${zl(a.cena, a.waluta)} / ${OKRES[a.interwal] || a.interwal}`, `${ile(a)} · odnawia się automatycznie, anulujesz w każdej chwili · płatność kartą`)).join('') +
        `</div>${zgodyZakupu()}${dalej(jezykStrony() === 'en' ? 'Tick both boxes above to go to payment.' : 'Zaznacz oba pola powyżej, żeby przejść do płatności.')}`;
      // Pola „dostęp od razu” i „Akceptuję Regulamin” wymagane: bez nich przycisk płatności jest nieaktywny
      wyborOpcji(el, [$('[name=zgoda14]', el), $('[name=regulamin]', el)], (id, b, kod) => kup(id, b, $('[name=zgoda14]', el), null, $('[name=regulamin]', el), kod));
    };
    rysuj(null);
    pobierzCennik().then(c => { if (c && el.isConnected) rysuj(c); });
  }

  // Formularz logowania: e-mail (link) i przycisk Google
  // Formularz logowania. Krok 1: przycisk „Zaakceptuj Regulamin i przejdź do logowania” (wyraźna akceptacja zamiast pola).
  // Krok 2: e-mail z linkiem albo przycisk Google; skrypt accounts.google.com ładujemy dopiero po akceptacji (kliknięciu).
  // Akceptacja zapamiętana w tej karcie (sessionStorage, z wersją Regulaminu), więc ponowne otwarcie okna jej nie powtarza.
  const AKC = 'hoebm-kursy:regulamin';
  function logowanie(el, poZalogowaniu) {
    el.innerHTML = `<div class="k-akc"><p class="k-meta">Logowanie i Konto działają według <a href="../regulamin/" target="_blank" rel="noopener">Regulaminu</a> House of EBM.</p>
        <p><button type="button" class="btn k-akc-btn">Zaakceptuj Regulamin i przejdź do logowania</button></p></div>
      <div class="k-krok2" hidden><form class="k-login" novalidate>
        <label for="kEmail">Adres e-mail</label>
        <div class="k-wiersz"><input id="kEmail" type="email" autocomplete="email" inputmode="email" required placeholder="imie@przyklad.pl">
        <button class="btn jasny" type="submit">Wyślij link</button></div>
        <label class="k-pole"><input type="checkbox" name="newsletter"><span>Chcę dostawać newsletter House of EBM na podany e-mail: informacje o nowych kursach, materiałach i ofertach. Mogę się wypisać w każdej chwili. <a href="../regulamin/#newsletter" target="_blank" rel="noopener">Regulamin newslettera</a>.</span></label>
        <p class="k-info" role="status" hidden></p>
      </form><div class="k-google" hidden><span>albo</span><div class="k-gbtn"></div>
        <p class="k-meta">Google przekaże nam Twój adres e-mail. Nie dostaniemy dostępu do Twojego konta Google.</p></div></div>
      <p class="k-adm">Administrator danych: House of EBM (Piotr Spychalski, Gdańsk). Do Konta wystarczy adres e-mail. <a href="../prywatnosc/" target="_blank" rel="noopener">Polityka prywatności</a></p>`;
    const f = $('form', el), info = $('.k-info', el), krok1 = $('.k-akc', el), krok2 = $('.k-krok2', el);
    const zgody = () => ({ newsletter: f.newsletter.checked });
    let wersja = null;
    const pokazKrok2 = async () => {
      krok1.hidden = true; krok2.hidden = false;
      const c = await pobierzCennik();
      wersja = (c && c.regulamin) || await regulamin();
      try { sessionStorage.setItem(AKC, wersja); } catch (e) { /* tryb prywatny */ }
      if (!c || !c.google || !el.isConnected) return;
      const g = $('.k-google', el);
      google(() => {
        g.hidden = false;
        window.google.accounts.id.initialize({ client_id: c.google, ux_mode: 'popup', callback: async r => {
          const { status, d } = await api('POST', '/api/zaloguj/google', { credential: r.credential, zgody: zgody(), regulamin: wersja });
          if (status === 200) { zapisz(d); if (poZalogowaniu) poZalogowaniu(); trasa(); } else { info.hidden = false; info.textContent = komunikat(d); }
        } });
        window.google.accounts.id.renderButton($('.k-gbtn', g), { theme: 'outline', size: 'large', text: 'signin_with', locale: 'pl', width: Math.min(400, Math.max(240, $('.k-wiersz', el).offsetWidth || 300)) });
      });
    };
    $('.k-akc-btn', el).addEventListener('click', () => { pokazKrok2(); $('#kEmail', el).focus(); });
    regulamin().then(v => { let z = null; try { z = sessionStorage.getItem(AKC); } catch (e) { /* tryb prywatny */ } if (z && z === v && el.isConnected) pokazKrok2(); });
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const email = $('#kEmail', el).value.trim(), b = $('button', f);
      b.disabled = true;
      const { status, d } = await api('POST', '/api/zaloguj', { email, zgody: zgody(), regulamin: wersja || await regulamin(), ...wroc() });
      b.disabled = false; info.hidden = false;
      info.innerHTML = status === 200
        ? `Wysłaliśmy link logowania na <b>${esc(email)}</b>. Kliknij go w ciągu 20 minut, najlepiej w tej przeglądarce.${d.link ? ` <br><small>Tryb testowy: <a href="${esc(d.link)}">otwórz link</a></small>` : ''}`
        : esc(komunikat(d));
    });
  }
  let gis = null;
  function google(gotowe) {
    if (window.google && window.google.accounts) return gotowe();
    if (!gis) gis = new Promise(ok => { const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = ok; document.head.appendChild(s); });
    gis.then(gotowe);
  }

  // Zablokowana lekcja (hak z lekcja()): oferta i logowanie
  function blokada(el, k, l) {
    if (!API) { el.insertAdjacentHTML('beforeend', `<p>${rodzajDostepu(k.slug) === 'logowanie' ? 'Logowanie' : 'Zakup kursów'} uruchamiamy wkrótce. Pytania: <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>.</p>`); return; }
    if (maDostep(k.slug)) {
      el.insertAdjacentHTML('beforeend', `<p>Masz dostęp do tego kursu, ale nie udało się wczytać lekcji. <button type="button" class="link" id="kPonow">Spróbuj ponownie</button></p>`);
      $('#kPonow', el).addEventListener('click', () => { k._tresc = 0; trasa(); });
      return;
    }
    if (rodzajDostepu(k.slug) === 'logowanie') {
      el.insertAdjacentHTML('beforeend', `<h2 class="k-h">Zaloguj się, kurs jest bezpłatny</h2><div id="kLogin"></div>`);
      logowanie($('#kLogin', el));
      return;
    }
    el.insertAdjacentHTML('beforeend', `<div class="k-oferta" id="kOferta"></div>${stan
      ? `<p class="k-meta">Zalogowano jako <b>${esc(stan.email)}</b>, bez dostępu do tego kursu. <button type="button" class="link" id="kWyloguj">Wyloguj</button></p>`
      : `<h2 class="k-h">Masz już dostęp?</h2><div id="kLogin"></div>`}`);
    oferta($('#kOferta', el), k.slug);
    if (stan) $('#kWyloguj', el).addEventListener('click', () => { zapisz(null); trasa(); });
    else logowanie($('#kLogin', el));
  }

  // Strona kursu: ramka „Kup kurs” nad programem, gdy kurs płatny i brak dostępu
  const stronaKursuBez = stronaKursu;
  stronaKursu = function (k) {
    stronaKursuBez(k);
    if (!API || !zamkniety(k.slug) || maDostep(k.slug)) return;
    const wolne = k.lekcje.filter(l => !l.platna).length;
    const box = document.createElement('section');
    box.className = 'k-zakup';
    const cel = $('.start', app);
    if (!platny(k.slug)) {
      box.innerHTML = `<h2>Kurs bezpłatny po zalogowaniu</h2><p>Bez logowania dostępny jest program i ${lekcjiSlownie(wolne)} z podglądem. Po zalogowaniu otworzą się wszystkie lekcje. Bez haseł: link na e-mail albo konto Google.</p>
        <p><button type="button" class="btn" data-konto>Zaloguj się</button></p>`;
      cel ? cel.after(box) : app.firstElementChild.appendChild(box);
      $('[data-konto]', box).addEventListener('click', otworzKonto);
      return;
    }
    box.innerHTML = `<h2>Pełna wersja kursu</h2><p>Bez zakupu dostępny jest program i ${lekcjiSlownie(wolne)} z podglądem. Zakup odblokowuje wszystkie lekcje, filmy i quiz.</p>
      <div class="k-oferta"></div><p class="k-meta">${stan ? `Zalogowano jako <b>${esc(stan.email)}</b>.` : `Masz już dostęp? <button type="button" class="link" data-konto>Zaloguj się</button>`}</p>`;
    cel ? cel.after(box) : app.firstElementChild.appendChild(box);
    oferta($('.k-oferta', box), k.slug);
    const z = $('[data-konto]', box);
    if (z) z.addEventListener('click', otworzKonto);
  };

  // Konto w nagłówku: „Zaloguj” albo e-mail; okno z logowaniem albo dostępem, portalem Stripe i wylogowaniem
  function pokazKonto() {
    const h = $('header.top');
    if (!h || !API) return;
    let b = $('#kontoBtn', h);
    if (!b) { b = document.createElement('button'); b.type = 'button'; b.id = 'kontoBtn'; b.className = 'link k-btn'; b.setAttribute('aria-haspopup', 'dialog'); b.addEventListener('click', otworzKonto); h.appendChild(b); }
    b.textContent = stan ? stan.email : 'Zaloguj się';
    b.title = stan ? 'Twoje konto' : 'Zaloguj się, żeby otworzyć kupione kursy';
  }
  function otworzKonto() {
    let d = $('#kontoOkno');
    if (!d) {
      d = document.createElement('dialog'); d.id = 'kontoOkno'; d.className = 'k-okno'; d.setAttribute('aria-labelledby', 'kontoTytul');
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
      document.body.appendChild(d);
    }
    const tytul = kursy => kursy.map(s => (KATALOG.kursy.find(x => x.slug === s) || { title: s }).title);
    d.innerHTML = `<form method="dialog"><button class="zamknij" aria-label="Zamknij">✕</button></form><h2 id="kontoTytul">${stan ? 'Twoje konto' : 'Zaloguj się'}</h2><div class="k-tresc"></div>`;
    const t = $('.k-tresc', d);
    if (!stan) {
      t.innerHTML = `<p>Bez haseł: dostaniesz link logowania na e-mail albo zalogujesz się przez Google. Jeśli masz już kupiony kurs, podaj adres użyty przy zakupie.</p><div></div>`;
      logowanie(t.lastElementChild, () => d.close());
    } else {
      const a = stan.abonament, w = stan.wszystkie && stan.wszystkie.aktywny ? stan.wszystkie : null;
      const dostep = w ? [`Wszystkie kursy ${w.do ? `do ${new Date(w.do * 1000).toLocaleDateString('pl-PL')}` : '(bez limitu czasu)'}`] : tytul(stan.kursy || []);
      const z = stan.zgody || {};
      t.innerHTML = `<p><b>${esc(stan.email)}</b></p>
        ${a ? `<p>${esc(a.nazwa || 'Abonament')}: ${a.aktywny ? `${a.status === 'past_due' ? 'płatność nieudana, ponawiamy' : 'aktywny'}${a.do ? `, opłacony do ${new Date(a.do * 1000).toLocaleDateString('pl-PL')}` : ''}` : 'nieaktywny'}</p>` : ''}
        <p>${dostep.length ? `Dostęp: ${dostep.map(esc).join(', ')}.` : 'Na tym adresie nie ma jeszcze kupionych kursów.'}</p>
        ${stan.konsultacje ? `<p>Konsultacje 1 h: do wykorzystania ${stan.konsultacje.zostalo} z ${stan.konsultacje.kupione}${stan.konsultacje.zostalo ? ' · termin: napisz na <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>' : ''}.</p>` : ''}
        ${(stan.odstapienie || []).map(x => `<p class="k-odst">${esc(x.nazwa)}, ${zl(x.kwota, x.waluta)}, kupione ${new Date(x.kiedy * 1000).toLocaleDateString('pl-PL')}. <button type="button" class="link" data-odstap="${esc(x.id)}">Odstąp od umowy tutaj</button></p>`).join('')}
        <fieldset class="k-zgody"><legend>Zgoda (nieobowiązkowa, możesz ją zmienić w każdej chwili)</legend>
          <label class="k-pole"><input type="checkbox" name="newsletter"${z.newsletter ? ' checked' : ''}><span>Newsletter House of EBM: nowe kursy, materiały i oferty</span></label>
          <span class="k-meta" id="kZgodyInfo" role="status"></span></fieldset>
        <p class="k-akcje">${stan.portal ? `<button type="button" class="btn jasny" id="kPortal">${a && a.aktywny ? 'Zarządzaj abonamentem' : 'Płatności i faktury'}</button>` : ''}<button type="button" class="link" id="kWyl">Wyloguj</button></p>
        <p class="k-meta"><button type="button" class="link" id="kWylWsz">Wyloguj na wszystkich urządzeniach</button></p>
        <p class="k-meta"><button type="button" class="link" id="kUsun">Usuń konto</button></p>`;
      $('#kWyl', t).addEventListener('click', () => { zapisz(null); d.close(); trasa(); });
      // Unieważnia wszystkie sesje tego konta (Worker podbija wersję sesji), potem wylogowuje tutaj
      $('#kWylWsz', t).addEventListener('click', async () => {
        const { status, d: r } = await api('POST', '/api/wyloguj', {});
        if (status !== 200 && status !== 401) return alert(komunikat(r));
        zapisz(null); d.close(); pasek('Wylogowano na wszystkich urządzeniach.'); trasa();
      });
      // Potwierdzenie w oknie Konta (zamiast confirm): tekst, przycisk działania i „Anuluj” (wraca do Konta)
      const potwierdz = (tekst, przycisk, dzialanie) => {
        t.innerHTML = `<p>${tekst}</p><p class="k-akcje"><button type="button" class="btn" id="kTak">${przycisk}</button><button type="button" class="link" id="kNie">Anuluj</button></p><p class="k-info" role="status" hidden></p>`;
        $('#kNie', t).addEventListener('click', otworzKonto);
        const b = $('#kTak', t);
        b.addEventListener('click', async () => { b.disabled = true; const blad = await dzialanie(); if (blad) { b.disabled = false; const i = $('.k-info', t); i.hidden = false; i.textContent = blad; } });
      };
      $('#kUsun', t).addEventListener('click', () => potwierdz(
        `Usunięcie konta jest trwałe. Stracisz dostęp do kursów bezpłatnych i kupionych${dostep.length ? ` (${dostep.map(esc).join(', ')})` : ''}.${a && a.aktywny ? ' Abonament zostanie od razu anulowany.' : ''} Dane zakupów zachowamy tak długo, jak wymagają tego przepisy podatkowe.`,
        'Usuń konto na stałe', async () => {
          const { status, d: r } = await api('POST', '/api/konto/usun', { potwierdz: true });
          if (status !== 200) return komunikat(r);
          zapisz(null); d.close(); pasek('Konto usunięte.'); trasa();
        }));
      $$('[data-odstap]', t).forEach(o => o.addEventListener('click', () => {
        const x = stan.odstapienie.find(y => y.id === o.dataset.odstap);
        potwierdz(`Czy na pewno chcesz odstąpić od umowy: ${esc(x.nazwa)}? Konsultacje z tego zakupu zostaną anulowane, a ${zl(x.kwota, x.waluta)} zwrócimy w ciągu 14 dni tą samą metodą płatności.`,
          'Potwierdzam odstąpienie od umowy', async () => {
            const { status, d: r } = await api('POST', '/api/konto/odstap', { zakup: x.id, potwierdz: true });
            if (status !== 200) return komunikat(r);
            zapisz({ ...stan, ...r }); pasek('Odstąpienie od umowy przyjęte. Potwierdzenie wysłaliśmy e-mailem.'); otworzKonto();
          });
      }));
      $$('.k-zgody input', t).forEach(i => i.addEventListener('change', async () => {
        const info = $('#kZgodyInfo', t);
        const { status, d: r } = await api('POST', '/api/konto/zgody', { [i.name]: i.checked });
        if (status === 200) { zapisz({ ...stan, ...r }); info.textContent = 'Zapisano.'; } else { i.checked = !i.checked; info.textContent = komunikat(r); }
      }));
      const p = $('#kPortal', t);
      if (p) p.addEventListener('click', async () => {
        p.disabled = true;
        const { status, d: r } = await api('POST', '/api/konto/portal', wroc());
        if (status === 200 && r.url) location.href = r.url; else { p.disabled = false; alert(komunikat(r)); }
      });
    }
    if (!d.open) d.showModal();
  }

  // Konsultacje (usługa): okno z ofertą, otwierane adresem kursy/?konsultacje (strona główna, opis EBM 302)
  // albo kliknięciem elementu z atrybutem data-konsultacje. Pole o 14 dniach dobrowolne (zgodaUsluga).
  function otworzKonsultacje() {
    let d = $('#konsultacjeOkno');
    if (!d) {
      d = document.createElement('dialog'); d.id = 'konsultacjeOkno'; d.className = 'k-okno'; d.setAttribute('aria-labelledby', 'konsTytul');
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
      document.body.appendChild(d);
    }
    d.innerHTML = `<form method="dialog"><button class="zamknij" aria-label="Zamknij">✕</button></form><h2 id="konsTytul">Konsultacje indywidualne</h2>
      <div class="k-tresc"><p>Spotkania on-line po 60 minut: temat i PICO, strategia wyszukiwania, tabela danych, wyniki, sprawdzenie artykułu. Nie musisz kupować kursu. Terminy ustalamy e-mailem; konsultacje wykorzystasz w ciągu 12 miesięcy. Zmiana terminu bezpłatnie do 48 godzin przed spotkaniem (<a href="../regulamin/#konsultacje">Regulamin, § 9</a>).</p>
      <div class="k-oferta"><p class="k-meta">Wczytuję cennik…</p></div></div>`;
    const el = $('.k-oferta', d);
    pobierzCennik().then(c => {
      if (c && c.sprzedaz === false) { el.innerHTML = `<p class="k-meta">Sprzedaż kursów ruszy w ciągu kilku dni. Jeśli chcesz kupić wcześniej albo dostać wiadomość o starcie, napisz na <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>. Logowanie, darmowe kursy i lekcje z podglądem działają już teraz.</p>`; return; }
      const u = (c ? c.produkty : []).filter(x => x.rodzaj === 'usluga').sort((a, b) => a.cena - b.cena);
      if (!u.length) { el.innerHTML = '<p class="k-meta">Nie udało się wczytać cennika. Spróbuj za chwilę albo napisz na <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>.</p>'; return; }
      el.innerHTML = `<div class="k-opcje">${u.map((x, i) => `<button type="button" class="k-opcja" aria-pressed="${i === 0}" data-kup="${esc(x.id)}"><span class="k-op-nazwa">${esc(x.nazwa)}</span><span class="k-op-cena">${zl(x.cena, x.waluta)}</span><span class="k-op-opis">cena końcowa${x.konsultacje > 1 ? ` · ${x.konsultacje} spotkań po 60 minut` : ' · 60 minut on-line'}</span></button>`).join('')}</div>` +
        `<label class="k-zgoda"><input type="checkbox" name="zgodaUsluga"><span>Chcę zacząć konsultacje przed upływem 14 dni. Żądam rozpoczęcia świadczenia usługi przed upływem terminu do odstąpienia od umowy. Przyjmuję do wiadomości, że jeśli odstąpię od umowy, zapłacę za konsultacje odbyte do tej chwili, a po odbyciu wszystkich konsultacji stracę prawo odstąpienia od umowy.</span></label><p class="k-meta">Jeśli nie zaznaczysz tego pola, pierwszą konsultację wyznaczymy po 14 dniach od zakupu. Do tego czasu możesz odstąpić od umowy bez podania przyczyny i bez kosztów.</p>${poleRegulaminu()}${dalej('Zaznacz „Akceptuję Regulamin”, żeby przejść do płatności.')}`;
      const zu = $('[name=zgodaUsluga]', el), reg = $('[name=regulamin]', el);
      wyborOpcji(el, [reg], (id, b, kod) => kup(id, b, null, zu, reg, kod));
    });
    d.showModal();
  }
  document.addEventListener('click', e => { const t = e.target.closest && e.target.closest('[data-konsultacje]'); if (t) { e.preventDefault(); otworzKonsultacje(); } });

  function pasek(tekst) {
    const p = document.createElement('p');
    p.className = 'k-pasek'; p.setAttribute('role', 'status'); p.textContent = tekst;
    document.body.appendChild(p);
    setTimeout(() => p.remove(), 7000);
  }

  // Powrót z linku logowania (?zaloguj=…) albo z Stripe Checkout (?kupiono=…): adres bez parametrów, potem przerysowanie
  async function start() {
    pokazKonto();
    if (!API) return;
    const q = new URLSearchParams(location.search), t = q.get('zaloguj'), s = q.get('kupiono'), kons = q.has('konsultacje');
    if (t || s || kons) history.replaceState(null, '', location.pathname + location.hash);
    if (kons) otworzKonsultacje();
    if (t) {
      const { status, d } = await api('POST', '/api/zaloguj/link', { t });
      if (status === 200) { zapisz(d); pasek(`Zalogowano: ${d.email}`); } else pasek(komunikat(d));
      return trasa();
    }
    if (s) {
      const { status, d } = await api('POST', '/api/kupiono', { s });
      // Sesję po zakupie Worker daje tylko zalogowanemu kupującemu; zakup bez logowania: link logowania na adres z płatności
      if (status === 200 && d.sesja) { zapisz(d); pasek('Dziękujemy! Zakup potwierdzony, kurs jest odblokowany. Potwierdzenie przyjdzie e-mailem.'); }
      else if (status === 200) pasek('Dziękujemy! Zakup potwierdzony. Na adres podany przy płatności wysłaliśmy link logowania: kliknij go, żeby otworzyć kurs.');
      else pasek(komunikat(d));
      return trasa();
    }
    if (stan) { // odśwież uprawnienia (np. po odnowieniu albo anulowaniu abonamentu)
      const { status, d } = await api('GET', '/api/ja');
      if (status === 200) { const przed = JSON.stringify([stan.kursy, stan.wszystkie, stan.abonament]); zapisz({ ...stan, ...d }); if (przed !== JSON.stringify([d.kursy, d.wszystkie, d.abonament])) trasa(); }
    }
  }

  // Bez prawdziwego DOM (testy odtwarzacza w Node) moduł tylko się definiuje
  if (typeof document.createElement !== 'function') return { blokada, otworz: otworzKonto, konsultacje: otworzKonsultacje, api, stan: () => stan, maDostep };
  const css = document.createElement('style');
  css.textContent = `
  .k-btn{margin-left:auto;display:inline-flex;align-items:center;min-height:40px;font:500 13px/1 var(--sans);color:var(--ink);white-space:nowrap;max-width:40vw;overflow:hidden;text-overflow:ellipsis}
  /* iPhone przybliża stronę przy fokusie na polu < 16px; pasek: cel dotyku min. 40px */
  .k-oferta{margin:14px 0}
  .k-opcje{display:grid;gap:10px;margin:14px 0 6px}
  .k-opcja{display:grid;grid-template-columns:1fr auto;gap:2px 18px;align-items:baseline;width:100%;text-align:left;padding:14px 18px;border:2px solid var(--ink);background:transparent;color:var(--ink);cursor:pointer;font:inherit}
  .k-opcja[aria-pressed=true]{background:var(--ink);color:#fff}
  .k-opcja:hover:not(:disabled){background:var(--ink-2);border-color:var(--ink-2);color:#fff}
  .k-op-nazwa{font:600 16px/1.3 var(--sans)}
  .k-op-cena{font:600 15px/1.3 var(--mono);white-space:nowrap;text-align:right}
  .k-op-opis{grid-column:1/-1;font:400 13px/1.45 var(--sans);opacity:.85}
  .k-dalej{margin:14px 0 6px}.k-dalej .btn:disabled{opacity:.5;cursor:not-allowed}
  .k-podpowiedz{margin:0 0 8px}
  .k-akc{margin:6px 0 4px}.k-akc .k-meta{margin:0 0 10px}.k-akc-btn{width:100%;max-width:400px}
  .k-kod{margin:12px 0 0;font-size:14px}.k-kod summary{cursor:pointer;color:var(--muted)}
  .k-kod-pole{display:flex;gap:8px;margin:8px 0 4px}.k-kod-pole input{flex:1;min-width:0;max-width:220px;font:500 16px/1.2 var(--mono);text-transform:uppercase;padding:8px 10px;border:1px solid var(--hair);background:transparent;color:var(--ink)}
  .k-kod-info{margin:0}.k-op-cena s{opacity:.6;font-weight:400;margin-right:4px}
  .k-adm{font-size:11px;line-height:1.4;color:var(--muted);margin:16px 0 0}.k-adm a{color:inherit}
  .k-google .btn{margin-bottom:6px}.k-google .k-meta{font-size:12px;margin:6px 0 0}
  .k-odst{font-size:14px}
  @media (max-width:560px){.k-zakup{padding:14px}.k-opcja{padding:12px 14px;gap:2px 12px}.k-op-nazwa{font-size:15px}.k-op-cena{font-size:14px}.k-op-cena s{display:block;margin:0;font-size:12px}}
  .k-zakup{border:1px solid var(--hair);background:var(--sheet);padding:18px 20px;margin:22px 0}
  .k-zakup h2{margin-top:0}
  .k-meta{font-size:14px;color:var(--muted)}
  .k-h{font-size:17px;margin:22px 0 6px}
  .k-login>label{display:block;font-size:14px;color:var(--muted);margin-bottom:6px}
  .k-wiersz{display:flex;gap:8px;flex-wrap:wrap}
  .k-wiersz input,.k-login input[type=email]{flex:1 1 220px;font:400 16px/1.4 var(--sans);padding:9px 11px;border:1px solid var(--hair);background:#fff;color:var(--ink-2)}
  .k-wiersz input:focus{outline:2px solid var(--ink);outline-offset:1px}
  .k-info{font-size:14px;margin-top:10px}
  .k-google{margin-top:14px}.k-google>span{display:block;font-size:13px;color:var(--muted);margin-bottom:8px}
  .k-okno{max-width:460px;width:calc(100% - 32px);border:1px solid var(--hair);background:var(--paper);color:var(--ink-2);padding:22px 24px}
  .k-okno::backdrop{background:rgba(27,25,40,.35)}
  .k-okno h2{margin-top:0}
  .k-okno .zamknij{position:absolute;right:12px;top:10px;background:none;border:0;font-size:18px;cursor:pointer;color:var(--muted)}
  .k-akcje{display:flex;gap:16px;align-items:center;flex-wrap:wrap}
  .k-zgoda,.k-pole,.k-login .k-pole,.k-login .k-zgoda{display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:1.45;color:var(--ink-2);margin:8px 0;flex-basis:100%;cursor:pointer}
  .k-zgoda input,.k-pole input{margin-top:3px;flex:none}
  .k-zgoda.brak span{color:var(--blood)}
    .k-zgody{border:0;padding:0;margin:14px 0}.k-zgody legend{font-size:13px;color:var(--muted);padding:0;margin-bottom:4px}
  .k-pasek{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--ink-2);color:#fff;padding:10px 16px;font:14px var(--sans);z-index:50;max-width:calc(100% - 32px)}
  `;
  document.head.appendChild(css);
  start();

  return { blokada, otworz: otworzKonto, konsultacje: otworzKonsultacje, api, stan: () => stan, maDostep };
})();
