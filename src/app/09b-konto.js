// Konto i płatności (Worker „kursy-dostep”, KATALOG.api): logowanie linkiem z e-maila albo przez Google (wymagane
// „Akceptuję Regulamin”, jedna dobrowolna zgoda na newsletter; skrypt Google dopiero po kliknięciu), kursy darmowe po
// zalogowaniu, zakup w Stripe Checkout (wybór opcji → „Przejdź do płatności”) po żądaniu dostępu przed upływem 14 dni
// i akceptacji Regulaminu, odstąpienie od umowy i usunięcie konta w Koncie, dociąganie zamkniętej treści.
// Haki odtwarzacza: KONTO.blokada(el, k, l) w zablokowanej lekcji, KURSY.wez (dociąga treść), trasa() po zmianie konta.
// Sesja (podpisany token) w localStorage; postęp nauki dalej tylko w przeglądarce.
const KONTO = (() => {
  const API = KATALOG.api || (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://localhost:8787' : null);
  const KLUCZ = 'hoebm-kursy:konto';
  const OKRES = { month: 'mies.', year: 'rok' };
  // Komunikaty błędów Workera w języku kursu (t() z 01-podstawy.js)
  const BLEDY = () => ({ siec: t('Nie udało się połączyć z serwerem. Spróbuj ponownie za chwilę.', 'Could not reach the server. Please try again in a moment.'), limit: t('Za dużo prób z tej sieci. Spróbuj ponownie za godzinę.', 'Too many attempts from this network. Try again in an hour.'), brak_regulaminu: t('Zaznacz pole „Akceptuję Regulamin”.', 'Tick the box accepting the Terms of Service.'), nie_mozna_odstapic: t('Od tego zakupu nie można już odstąpić w Koncie. Napisz na info@houseofebm.com.', 'You can no longer withdraw from this purchase in your Account. Write to info@houseofebm.com.'), sprzedaz_wkrotce: t('Sprzedaż kursów ruszy w ciągu kilku dni. Napisz na info@houseofebm.com, jeśli chcesz kupić wcześniej.', 'Course sales will open within a few days. Write to info@houseofebm.com if you want to buy earlier.'), za_duzo: t('Wysłaliśmy już kilka linków. Sprawdź skrzynkę (także spam) albo spróbuj za godzinę.', 'We have already sent several links. Check your inbox (and spam) or try again in an hour.'), zly_email: t('Sprawdź adres e-mail.', 'Check your e-mail address.'),
    link_niewazny: t('Link logowania wygasł albo był już nieważny. Poproś o nowy.', 'The sign-in link has expired or is no longer valid. Request a new one.'), google: t('Nie udało się zalogować przez Google.', 'Could not sign in with Google.'),
    brak_zgody_14: t('Zaznacz pole o rozpoczęciu dostępu przed upływem 14 dni.', 'Tick the box about starting access before the 14 days are over.'), konto_usuniete: t('To konto zostało usunięte, a ten zakup należał do niego. W razie pytań napisz na info@houseofebm.com.', 'This account has been deleted and this purchase belonged to it. If you have questions, write to info@houseofebm.com.'), nieoplacone: t('Płatność nie została jeszcze potwierdzona. Jeśli pieniądze zeszły z konta, odśwież stronę za minutę.', 'The payment has not been confirmed yet. If the money has left your account, refresh the page in a minute.'), stara_sesja: t('Zaloguj się adresem e-mail użytym przy zakupie.', 'Sign in with the e-mail address you used for the purchase.'),
    kod_nieznany: t('Nie ma takiego kodu albo już nie działa.', 'This code does not exist or no longer works.'), kod_wygasl: t('Ten kod już wygasł.', 'This code has expired.'), kod_tylko_pln: t('Ten kod działa tylko przy cenach w złotych.', 'This code only works with prices in Polish złoty (PLN).'), kod_eur_jeszcze_nie: t('Kody rabatowe nie działają jeszcze przy cenach w euro.', 'Discount codes do not yet work with prices in euros.'), kod_wyczerpany: t('Limit użyć tego kodu się wyczerpał.', 'This code has reached its usage limit.'), kod_nie_dotyczy: t('Ten kod nie dotyczy wybranej opcji.', 'This code does not apply to the selected option.'), kod_ponizej_minimum: t('Tego kodu nie można użyć przy tej opcji.', 'This code cannot be used with this option.'),
    kod_abonament_logowanie: t('Kod rabatowy na abonament działa po zalogowaniu: najpierw się zaloguj (przycisk konta u góry strony).', 'A discount code for the subscription works after signing in: sign in first (account button at the top of the page).'), kod_abonament_uzyty: t('Rabat na abonament przysługuje raz. Na tym koncie został już wykorzystany.', 'The subscription discount can be used once. It has already been used on this account.'), abonament_trwa: t('Masz już aktywny abonament, więc kod na abonament nie zadziała.', 'You already have an active subscription, so a subscription code will not work.'),
    kod_wymaga_logowania: t('Kod daje bezpłatny dostęp do konta: najpierw się zaloguj (przycisk konta u góry strony).', 'This code gives free access to an account: sign in first (account button at the top of the page).'), kod_uzyty: t('Ten kod został już użyty na Twoim koncie dla tej opcji.', 'This code has already been used on your account for this option.') });
  const data = sek => new Date(sek * 1000).toLocaleDateString(t('pl-PL', 'en-GB'));

  let stan = (() => { try { return JSON.parse(localStorage.getItem(KLUCZ)); } catch (e) { return null; } })();
  const zapisz = s => { stan = s; try { s ? localStorage.setItem(KLUCZ, JSON.stringify(s)) : localStorage.removeItem(KLUCZ); } catch (e) { /* tryb prywatny */ } pokazKonto(); };
  const cennik = {}; // osobno dla stron polskich i angielskich: na angielskich Worker może podać ceny w euro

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
  const zalogowany = () => !!(stan && stan.sesja); // wyborOpcji ma własne „stan” (pola zgód)
  const wroc = () => ({ wroc: location.origin + location.pathname, hash: location.hash || '#/', ...(jezykStrony() === 'en' ? { jezyk: 'en' } : {}) }); // powrót i język: kasa, portal, e-mail z linkiem;
  const komunikat = d => BLEDY()[d && d.blad] || t('Coś poszło nie tak. Spróbuj ponownie albo napisz na info@houseofebm.com.', 'Something went wrong. Try again or write to info@houseofebm.com.');

  // Dostęp do kursu (KATALOG.kursy[i].dostep): brak = publiczny, „logowanie” = darmowy po zalogowaniu, „platny” = zakup
  const platny = slug => dostepKursu(slug) === 'platny';
  const zamkniety = slug => !!dostepKursu(slug);
  const maDostep = slug => !zamkniety(slug) || !!(stan && (stan.kursy || []).includes(slug));
  // Wersja Regulaminu z Workera (zapisywana przy logowaniu i zakupie); null, gdy cennik się nie wczytał: wtedy prosimy o ponowną próbę
  const regulamin = async () => ((await pobierzCennik()) || {}).regulamin || null;
  const poleRegulaminu = () => `<label class="k-zgoda"><input type="checkbox" name="regulamin"><span>Akceptuję <a href="../regulamin/" target="_blank" rel="noopener">Regulamin</a> House of EBM.</span></label>`;
  // Zgody przed kasą dla treści cyfrowych (kurs, pakiet, abonament). Na stronie angielskiej wersji kursu teksty od PRAWNE
  // (zgody-en.md, 16.12); link do angielskiego tłumaczenia /terms/ (wiąże wersja polska).
  const zgodyZakupu = () => jezykStrony() === 'en'
    ? `<p class="k-meta">You get access immediately after payment. That is why this purchase requires ticking the box below: once access has started, you can no longer withdraw from the contract (Article 38(1)(13) of the Polish Consumer Rights Act).</p><label class="k-zgoda"><input type="checkbox" name="zgoda14"><span>I request that the supply of digital content begin before the end of the 14-day withdrawal period, and I acknowledge that I lose my right of withdrawal once access has started.</span></label><label class="k-zgoda"><input type="checkbox" name="regulamin"><span>I accept the <a href="../terms/" target="_blank" rel="noopener">Terms of Service</a> (the Polish version is binding).</span></label>`
    : `<p class="k-meta">Dostęp dostajesz od razu po zapłacie. Dlatego zakup wymaga zaznaczenia poniższego pola: po rozpoczęciu dostępu nie możesz odstąpić od umowy (art. 38 ust. 1 pkt 13 ustawy o prawach konsumenta).</p><label class="k-zgoda"><input type="checkbox" name="zgoda14"><span>Żądam rozpoczęcia dostarczania treści cyfrowych przed upływem 14 dni na odstąpienie od umowy i przyjmuję do wiadomości, że z chwilą rozpoczęcia dostępu tracę prawo odstąpienia od umowy.</span></label>${poleRegulaminu()}`;
  const brakPola = pole => { pole.closest('.k-zgoda').classList.add('brak'); pole.focus(); };
  // Nieudane pobranie nie zostaje w pamięci: następne otwarcie oferty próbuje ponownie
  const pobierzCennik = () => { const j = jezykStrony() === 'en' ? 'en' : 'pl';
    return cennik[j] || (cennik[j] = API ? api('GET', `/api/produkty${j === 'en' ? '?jezyk=en' : ''}`).then(r => r.status === 200 ? r.d : (cennik[j] = null)) : Promise.resolve(null)); };

  // Płatna treść: dopisywana do tych samych obiektów lekcji (KURSY.dane trzyma kurs w pamięci); podpisy filmów i obrazków ważne 6 h
  async function dociagnij(k) {
    if (!API || !stan || !zamkniety(k.slug) || !(maDostep(k.slug) || stan.admin) || (k._tresc || 0) > Date.now() / 1000 + 600) return k;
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
  const jezykStrony = () => { const sl = (location.hash.match(/^#\/([\w-]+)/) || [])[1]; return ((KATALOG.kursy || []).find(k => k.slug === sl) || {}).lang || (sl ? 'pl' : JEZYK_LISTY); };
  const nazwaProduktu = x => (jezykStrony() === 'en' && x.nazwa_en) || x.nazwa;
  async function kup(produkt, przycisk, zgoda, zgodaUsl, reg, kod) {
    if (zgoda && !zgoda.checked) return brakPola(zgoda);
    if (reg && !reg.checked) return brakPola(reg);
    const wersja = await regulamin();
    if (!wersja) return alert(komunikat({ blad: 'siec' }));
    if (przycisk) { przycisk.disabled = true; przycisk.dataset.tekst = przycisk.innerHTML; przycisk.textContent = t('Przechodzę do płatności…', 'Going to payment…'); }
    const { status, d } = await api('POST', '/api/kup', { produkt, regulamin: wersja, ...(zgoda ? { zgoda14: true } : {}), ...(zgodaUsl && zgodaUsl.checked ? { zgodaUsluga: true } : {}), ...(kod ? { kod } : {}), ...wroc() });
    if (status === 200 && d.url) { location.href = d.url; return; }
    // Kod −100% na kurs albo pakiet: Worker od razu nadaje dostęp, bez kasy Stripe
    if (status === 200 && d.przyznano) { const { ok, przyznano, ...konto } = d; zapisz({ ...stan, ...konto }); pasek(t('Kod przyjęty: dostęp jest odblokowany. Potwierdzenie przyjdzie e-mailem.', 'Code accepted: your access is unlocked. We will send a confirmation by e-mail.')); trasa(); return; }
    if (przycisk) { przycisk.disabled = false; przycisk.innerHTML = przycisk.dataset.tekst; }
    alert(komunikat(status === 429 ? { blad: 'limit' } : d));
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
    if (opcje.every(o => o.dataset.kup.startsWith('usluga:'))) $('.k-kod', el).hidden = true; // kodów nie stosujemy do konsultacji (Regulamin § 10 ust. 8)
    let kod = null, proba = 0; // proba: odpowiedź na wcześniejsze sprawdzenie kodu nie zmienia już innej opcji
    const tekstDalej = b.textContent, tekstPodp = podp.textContent;
    const cenaPrzed = o => { const c = $('.k-op-cena', o); if (!c.dataset.przed) c.dataset.przed = c.innerHTML; return c; };
    const sprawdzKod = async () => {
      opcje.forEach(o => { const c = cenaPrzed(o), n = $('.k-op-naj', o); c.innerHTML = c.dataset.przed; if (n) n.remove(); });
      kod = null; b.textContent = tekstDalej; podp.textContent = tekstPodp;
      const k = pole.value.trim(), nr = ++proba;
      if (!k) { info.hidden = true; return; }
      const o = wybrana(), { status, d } = await api('POST', '/api/rabat', { kod: k, produkt: o.dataset.kup, ...(jezykStrony() === 'en' ? { jezyk: 'en' } : {}) });
      if (nr !== proba) return;
      info.hidden = false;
      if (status !== 200) { info.textContent = komunikat(status === 429 ? { blad: 'limit' } : d); return; }
      kod = d.kod;
      const c = cenaPrzed(o), okres = c.dataset.przed.match(/\s\/\s.*$/);
      // Przekreślona jest cena odniesienia: najniższa z 30 dni przed obniżką (zwykle równa regularnej); bez przekreślenia, gdy kod jej nie obniża
      // Rabat na część opłat abonamentu: nie „9,75 zł / mies.”, bo to nie jest stała cena
      const okresZKodem = d.czas === 'once' ? (d.interwal === 'year' ? t(' za pierwszy rok', ' for the first year') : t(' za pierwszy miesiąc', ' for the first month'))
        : `${okres ? t(okres[0], d.interwal === 'year' ? ' / year' : ' / month') : ''}${d.czas === 'repeating' ? t(` przez ${d.miesiace} mies.`, ` for ${d.miesiace} months`) : ''}`;
      const kw = gr => kwota(gr, d.waluta);
      const naj = d.najnizsza, odniesienie = naj ? naj.cena : d.przed;
      c.innerHTML = `${odniesienie > d.cena ? `<s>${kw(odniesienie)}</s> ` : ''}${kw(d.cena)}<span class="k-op-okres">${okresZKodem}</span>`;
      if (naj) c.insertAdjacentHTML('afterend', `<span class="k-op-opis k-op-naj">${naj.od === 'sprzedaz' ? t('Najniższa cena od rozpoczęcia sprzedaży', 'Lowest price since the start of sales') : t('Najniższa cena z 30 dni przed obniżką', 'Lowest price in the 30 days before the reduction')}: ${kw(naj.cena)}</span>`);
      const zaDarmo = d.cena === 0 && !d.abonament;
      if (zaDarmo) { b.textContent = t('Odbierz dostęp', 'Get access'); podp.textContent = tekstPodp.replace(t('przejść do płatności', 'go to payment'), t('odebrać dostęp', 'get access')); }
      // Zasady kodu widoczne przed kasą: termin i limit użyć (Regulamin § 10 ust. 8)
      const dzien = d.do && new Date(d.do * 1000).toLocaleDateString(t('pl-PL', 'en-GB'), { timeZone: 'Europe/Warsaw', day: 'numeric', month: 'long', year: 'numeric' });
      const granice = (dzien ? t(` Kod ważny do ${dzien} włącznie.`, ` Code valid until ${dzien} (inclusive).`) : '') + (d.limit ? t(` Limit użyć kodu: ${d.limit} (łącznie dla wszystkich klientów).`, ` The code can be used ${d.limit} ${d.limit === 1 ? 'time' : 'times'} in total across all customers.`) : '');
      info.textContent = (zaDarmo ? t(`Kod ${d.kod}: dostęp bez płatności${zalogowany() ? '' : ' (wymaga zalogowania)'}.`, `Code ${d.kod}: access without payment${zalogowany() ? '' : ' (sign-in required)'}.`) : d.abonament ? `${t('Kod', 'Code')} ${d.kod}: ${t(d.warunki.pl, d.warunki.en)} ${t(d.zasady.pl, d.zasady.en)}${zalogowany() ? '' : t(' Przed zapłatą zaloguj się.', ' Sign in before you pay.')}` : t(`Kod ${d.kod}: ${d.opis}. Rabat odejmie się w kasie Stripe.`, `Code ${d.kod} applied. The discount will be deducted at the Stripe checkout.`)) + granice;
    };
    $('[data-kod]', el).addEventListener('click', sprawdzKod);
    pole.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sprawdzKod(); } });
    opcje.forEach(o => o.addEventListener('click', () => { opcje.forEach(x => x.setAttribute('aria-pressed', String(x === o))); if (kod || pole.value.trim()) sprawdzKod(); })); // skasowany kod przestaje działać
    const stan = () => { const ok = wymagane.every(p => p.checked); b.disabled = !ok; podp.hidden = ok; };
    wymagane.forEach(p => p.addEventListener('change', () => { p.closest('.k-zgoda').classList.remove('brak'); stan(); }));
    b.addEventListener('click', () => naDalej(wybrana().dataset.kup, b, kod));
    stan();
  }

  const W_PRZYGOTOWANIU = () => t('Kurs w przygotowaniu. Sprzedaż jeszcze nie ruszyła.', 'This course is in preparation. It is not on sale yet.');
  // Oferta: kurs (bezterminowo), wszystkie kursy (pakiet, np. 12 miesięcy), ewentualnie abonament. Ceny z Workera,
  // cena kursu od razu z KATALOG. Przed kasą wymagane wyraźne żądanie dostępu przed upływem 14 dni (treść cyfrowa).
  function oferta(el, kursSlug) {
    const slug = kursBazowy(kursSlug); // wersja EN kupuje kurs bazowy
    const p = (KATALOG.produkty || {})[slug];
    const rysuj = c => {
      if (c && c.sprzedaz === false) { el.innerHTML = t(`<p class="k-meta">Sprzedaż kursów ruszy w ciągu kilku dni. Jeśli chcesz kupić wcześniej albo dostać wiadomość o starcie, napisz na <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>. Logowanie, darmowe kursy i lekcje z podglądem działają już teraz.</p>`, `<p class="k-meta">Course sales are currently paused. To buy a course or hear when sales open, write to <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>. Sign-in, free courses and preview lessons are available now.</p>`); return; }
      const eur = KATALOG.cenyEUR && jezykStrony() === 'en' && p && p.cena_eur; // zanim Worker poda cennik: cena z katalogu w walucie strony
      const lista = c ? c.produkty : p ? [{ id: `kurs:${slug}`, rodzaj: 'kurs', kurs: slug, nazwa: p.nazwa, cena: eur ? p.cena_eur : p.cena, waluta: eur ? 'eur' : p.waluta }] : [];
      // Pakiety i abonamenty z listą „kursy” pokazujemy tylko przy kursach, które obejmują (np. Ścieżka EBM)
      const obejmuje = x => !x.kursy || x.kursy.includes(slug);
      const kurs = lista.find(x => x.rodzaj === 'kurs' && x.kurs === slug), pakiety = lista.filter(x => x.rodzaj === 'pakiet' && obejmuje(x));
      const abo = lista.filter(x => x.rodzaj === 'abonament' && obejmuje(x)).sort((a, b) => a.cena - b.cena);
      const ile = x => x.kursy ? t(`${x.kursy.length} ${x.kursy.length < 5 ? 'kursy' : 'kursów'}`, `${x.kursy.length} courses`) : t('wszystkie kursy', 'all courses');
      // Strony angielskie z cenami w euro: EBM 302 jest dziś tylko po polsku (termin wersji EN z site.json → terminyEN)
      const uwaga302 = x => KATALOG.termin302En && x.waluta === 'eur' && (!x.kursy || x.kursy.includes('ebm-302')) ? ` · EBM 302 in English ${esc(KATALOG.termin302En)}; available in Polish now` : '';
      const czas = x => !x.dni ? t('bez limitu czasu', 'with no time limit') : t(`na ${x.dni} dni, bez odnawiania`, `for ${x.dni} days, no automatic renewal`);
      const opcja = (x, glowna, nazwa, cena, opis) => `<button type="button" class="k-opcja" aria-pressed="${glowna}" data-kup="${esc(x.id)}"><span class="k-op-nazwa">${nazwa}</span><span class="k-op-cena">${cena}</span><span class="k-op-opis">${opis}</span></button>`;
      // Kolejność: wybór opcji (cennik), potem zgody, potem kod rabatowy i przycisk płatności
      el.innerHTML = `<div class="k-opcje">` +
        (kurs ? opcja(kurs, true, t('Kurs', 'Course'), kwota(kurs.cena, kurs.waluta), t('jednorazowo · dostęp bez limitu czasu', 'one-off payment · access with no time limit')) : '') +
        pakiety.map(pakiet => opcja(pakiet, false, esc(nazwaProduktu(pakiet)), kwota(pakiet.cena, pakiet.waluta), `${t('jednorazowo', 'one-off payment')} · ${ile(pakiet)} ${czas(pakiet)}${pakiet.konsultacje ? t(` · w Pakiecie bezpłatnie dodajemy ${pakiet.konsultacje} h konsultacji`, ` · with the Package we add ${pakiet.konsultacje} h of consultation free of charge`) : ''}${uwaga302(pakiet)}`)).join('') +
        abo.map(a => opcja(a, false, esc(nazwaProduktu(a)), `${kwota(a.cena, a.waluta)} / ${t(OKRES[a.interwal] || a.interwal, a.interwal)}`, `${ile(a)} · ${t('odnawia się automatycznie, anulujesz w każdej chwili · płatność kartą', 'renews automatically, cancel at any time · card payment')}${uwaga302(a)}`)).join('') +
        `</div>${zgodyZakupu()}${dalej(jezykStrony() === 'en' ? 'Tick both boxes above to go to payment.' : 'Zaznacz oba pola powyżej, żeby przejść do płatności.')}`;
      // Pola „dostęp od razu” i „Akceptuję Regulamin” wymagane: bez nich przycisk płatności jest nieaktywny
      wyborOpcji(el, [$('[name=zgoda14]', el), $('[name=regulamin]', el)], (id, b, kod) => kup(id, b, $('[name=zgoda14]', el), null, $('[name=regulamin]', el), kod));
    };
    rysuj(null);
    pobierzCennik().then(c => { if (c && el.isConnected) rysuj(c); });
  }

  // Formularz logowania. Krok 1: przycisk „Zaakceptuj Regulamin i przejdź do logowania” (wyraźna akceptacja zamiast pola).
  // Krok 2: e-mail z linkiem albo przycisk Google; skrypt accounts.google.com ładujemy dopiero po akceptacji (kliknięciu).
  // Akceptacja zapamiętana w tej karcie (sessionStorage, z wersją Regulaminu), więc ponowne otwarcie okna jej nie powtarza.
  const AKC = 'hoebm-kursy:regulamin';
  function logowanie(el, poZalogowaniu) {
    el.innerHTML = `<div class="k-akc"><p class="k-meta">${t('Logowanie i Konto działają według <a href="../regulamin/" target="_blank" rel="noopener">Regulaminu</a> House of EBM.', 'Sign-in and the Account are governed by the House of EBM <a href="../terms/" target="_blank" rel="noopener">Terms of Service</a>.')}</p>
        <p><button type="button" class="btn k-akc-btn">${t('Zaakceptuj Regulamin i przejdź do logowania', 'Accept the Terms and continue to sign-in')}</button></p></div>
      <div class="k-krok2" hidden><form class="k-login" novalidate>
        <label for="kEmail">${t('Adres e-mail', 'E-mail address')}</label>
        <div class="k-wiersz"><input id="kEmail" type="email" autocomplete="email" inputmode="email" required placeholder="${t('imie@przyklad.pl', 'name@example.com')}">
        <button class="btn jasny" type="submit">${t('Wyślij link', 'Send link')}</button></div>
        <label class="k-pole"><input type="checkbox" name="newsletter"><span>${t('Chcę dostawać newsletter House of EBM na podany e-mail: informacje o nowych kursach, materiałach i ofertach. Mogę się wypisać w każdej chwili. <a href="../regulamin/#newsletter" target="_blank" rel="noopener">Regulamin newslettera</a>.', 'I want to receive the House of EBM newsletter at this e-mail: news about courses, materials and offers. I can unsubscribe at any time. <a href="../terms/#newsletter" target="_blank" rel="noopener">Newsletter terms</a>.')}</span></label>
        <p class="k-info" role="status" hidden></p>
      </form><div class="k-google" hidden><span>${t('albo', 'or')}</span><div class="k-gbtn"></div>
        <p class="k-meta">${t('Google przekaże nam Twój adres e-mail. Nie dostaniemy dostępu do Twojego konta Google.', 'Google will share your e-mail address with us. We do not get access to your Google account.')}</p></div></div>
      <p class="k-adm">${t('Administrator danych: House of EBM (Piotr Spychalski, Gdańsk). Do Konta wystarczy adres e-mail. <a href="../prywatnosc/" target="_blank" rel="noopener">Polityka prywatności</a>', 'Data controller: House of EBM (Piotr Spychalski, Gdańsk, Poland). An e-mail address is all the Account needs. <a href="../privacy/" target="_blank" rel="noopener">Privacy Policy</a>')}</p>`;
    const f = $('form', el), info = $('.k-info', el), krok1 = $('.k-akc', el), krok2 = $('.k-krok2', el);
    const zgody = () => ({ newsletter: f.newsletter.checked });
    let wersja = null;
    const pokazKrok2 = async () => {
      krok1.hidden = true; krok2.hidden = false;
      const c = await pobierzCennik();
      wersja = c && c.regulamin;
      if (wersja) try { sessionStorage.setItem(AKC, wersja); } catch (e) { /* tryb prywatny */ }
      if (!c || !c.google || !el.isConnected) return;
      const g = $('.k-google', el);
      google(() => {
        g.hidden = false;
        window.google.accounts.id.initialize({ client_id: c.google, ux_mode: 'popup', callback: async r => {
          const { status, d } = await api('POST', '/api/zaloguj/google', { credential: r.credential, zgody: zgody(), regulamin: wersja });
          if (status === 200) { zapisz(d); if (poZalogowaniu) poZalogowaniu(); trasa(); } else { info.hidden = false; info.textContent = komunikat(d); }
        } });
        window.google.accounts.id.renderButton($('.k-gbtn', g), { theme: 'outline', size: 'large', text: 'signin_with', locale: JEZYK, width: Math.min(400, Math.max(240, $('.k-wiersz', el).offsetWidth || 300)) });
      });
    };
    $('.k-akc-btn', el).addEventListener('click', () => { pokazKrok2(); $('#kEmail', el).focus(); });
    regulamin().then(v => { let z = null; try { z = sessionStorage.getItem(AKC); } catch (e) { /* tryb prywatny */ } if (z && z === v && el.isConnected) pokazKrok2(); });
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const email = $('#kEmail', el).value.trim(), b = $('button', f);
      b.disabled = true;
      wersja = wersja || await regulamin();
      const { status, d } = wersja ? await api('POST', '/api/zaloguj', { email, zgody: zgody(), regulamin: wersja, ...wroc() }) : { d: { blad: 'siec' } };
      b.disabled = false; info.hidden = false;
      info.innerHTML = status === 200
        ? `${t(`Wysłaliśmy link logowania na <b>${esc(email)}</b>. Kliknij go w ciągu 20 minut, najlepiej w tej przeglądarce.`, `We have sent a sign-in link to <b>${esc(email)}</b>. Click it within 20 minutes, ideally in this browser.`)}${d.link ? ` <br><small>${t('Tryb testowy', 'Test mode')}: <a href="${esc(d.link)}">${t('otwórz link', 'open link')}</a></small>` : ''}`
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
    if (!API) { el.insertAdjacentHTML('beforeend', `<p>${dostepKursu(k.slug) === 'logowanie' ? t('Logowanie uruchamiamy wkrótce.', 'Sign-in is coming soon.') : t('Zakup kursów uruchamiamy wkrótce.', 'Course purchases are coming soon.')} ${t('Pytania', 'Questions')}: <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>.</p>`); return; }
    if (maDostep(k.slug)) {
      el.insertAdjacentHTML('beforeend', `<p>${t('Masz dostęp do tego kursu, ale nie udało się wczytać lekcji.', 'You have access to this course, but the lesson could not be loaded.')} <button type="button" class="link" id="kPonow">${t('Spróbuj ponownie', 'Try again')}</button></p>`);
      $('#kPonow', el).addEventListener('click', () => { k._tresc = 0; trasa(); });
      return;
    }
    if (dostepKursu(k.slug) === 'logowanie') {
      el.insertAdjacentHTML('beforeend', `<h2 class="k-h">${t('Zaloguj się, kurs jest bezpłatny', 'Sign in: this course is free')}</h2><div id="kLogin"></div>`);
      logowanie($('#kLogin', el));
      return;
    }
    const sprzedaz = wSprzedazy(k.slug);
    el.insertAdjacentHTML('beforeend', `${sprzedaz ? '<div class="k-oferta" id="kOferta"></div>' : `<p class="k-meta k-przyg">${W_PRZYGOTOWANIU()}</p>`}${stan
      ? `<p class="k-meta">${t(`Zalogowano jako <b>${esc(stan.email)}</b>, bez dostępu do tego kursu.`, `Signed in as <b>${esc(stan.email)}</b>, without access to this course.`)} <button type="button" class="link" id="kWyloguj">${t('Wyloguj', 'Sign out')}</button></p>`
      : `<h2 class="k-h">${t('Masz już dostęp?', 'Already have access?')}</h2><div id="kLogin"></div>`}`);
    if (sprzedaz) oferta($('#kOferta', el), k.slug);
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
      box.innerHTML = `<h2>${t('Kurs bezpłatny po zalogowaniu', 'Free course after sign-in')}</h2><p>${t(`Bez logowania dostępny jest program i ${lekcjiSlownie(wolne)} z podglądem. Po zalogowaniu otworzą się wszystkie lekcje. Bez haseł: link na e-mail albo konto Google.`, `Without signing in you can see the syllabus and ${lekcjiSlownie(wolne)} as a preview. After signing in, all lessons open. No passwords: a link by e-mail or your Google account.`)}</p>
        <p><button type="button" class="btn" data-konto>${t('Zaloguj się', 'Sign in')}</button></p>`;
      cel ? cel.after(box) : app.firstElementChild.appendChild(box);
      $('[data-konto]', box).addEventListener('click', otworzKonto);
      return;
    }
    if (!wSprzedazy(k.slug)) {
      box.innerHTML = `<h2>${t('Kurs w przygotowaniu', 'Course in preparation')}</h2><p>${t('Sprzedaż jeszcze nie ruszyła.', 'It is not on sale yet.')} ${t(`Teraz dostępny jest program i ${lekcjiSlownie(wolne)} z podglądem.`, `For now you can see the syllabus and ${lekcjiSlownie(wolne)} as a preview.`)}</p>
      <p class="k-meta">${stan ? t(`Zalogowano jako <b>${esc(stan.email)}</b>.`, `Signed in as <b>${esc(stan.email)}</b>.`) : `${t('Masz już dostęp?', 'Already have access?')} <button type="button" class="link" data-konto>${t('Zaloguj się', 'Sign in')}</button>`}</p>`;
      cel ? cel.after(box) : app.firstElementChild.appendChild(box);
      const z = $('[data-konto]', box);
      if (z) z.addEventListener('click', otworzKonto);
      return;
    }
    box.innerHTML = `<h2>${t('Pełna wersja kursu', 'Full version of the course')}</h2><p>${t(`Bez zakupu dostępny jest program i ${lekcjiSlownie(wolne)} z podglądem. Zakup odblokowuje wszystkie lekcje${k.wideoMin ? ', filmy' : ''} i quiz.`, `Without buying you can see the syllabus and ${lekcjiSlownie(wolne)} as a preview. Buying unlocks all lessons${k.wideoMin ? ', videos' : ''} and the quiz.`)}</p>
      <div class="k-oferta"></div><p class="k-meta">${stan ? t(`Zalogowano jako <b>${esc(stan.email)}</b>.`, `Signed in as <b>${esc(stan.email)}</b>.`) : `${t('Masz już dostęp?', 'Already have access?')} <button type="button" class="link" data-konto>${t('Zaloguj się', 'Sign in')}</button>`}</p>`;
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
    b.textContent = stan ? stan.email : t('Zaloguj się', 'Sign in');
    b.title = stan ? t('Twoje konto', 'Your account') : t('Zaloguj się, żeby otworzyć kupione kursy', 'Sign in to open the courses you bought');
  }
  function otworzKonto() {
    let d = $('#kontoOkno');
    if (!d) {
      d = document.createElement('dialog'); d.id = 'kontoOkno'; d.className = 'k-okno'; d.setAttribute('aria-labelledby', 'kontoTytul');
      d.addEventListener('click', e => { if (e.target === d) d.close(); });
      document.body.appendChild(d);
    }
    // Kurs i jego wersja językowa to jeden zakup: jeden tytuł, w języku strony
    const tytul = kursy => [...new Set(kursy.map(kursBazowy))].map(b => (KATALOG.kursy.find(x => kursBazowy(x.slug) === b && x.lang === JEZYK) || KATALOG.kursy.find(x => x.slug === b) || { title: b }).title);
    d.innerHTML = `<form method="dialog"><button class="zamknij" aria-label="${t('Zamknij', 'Close')}">✕</button></form><h2 id="kontoTytul">${stan ? t('Twoje konto', 'Your account') : t('Zaloguj się', 'Sign in')}</h2><div class="k-tresc"></div>`;
    const tr = $('.k-tresc', d);
    if (!stan) {
      tr.innerHTML = `<p>${t('Bez haseł: dostaniesz link logowania na e-mail albo zalogujesz się przez Google. Jeśli masz już kupiony kurs, podaj adres użyty przy zakupie.', 'No passwords: you get a sign-in link by e-mail or sign in with Google. If you have already bought a course, use the address from the purchase.')}</p><div></div>`;
      logowanie(tr.lastElementChild, () => d.close());
    } else {
      const a = stan.abonament, w = stan.wszystkie && stan.wszystkie.aktywny ? stan.wszystkie : null;
      const dostep = w ? [w.do ? t(`Wszystkie kursy do ${data(w.do)}`, `All courses until ${data(w.do)}`) : t('Wszystkie kursy (bez limitu czasu)', 'All courses (no time limit)')] : tytul(stan.kursy || []);
      const z = stan.zgody || {};
      tr.innerHTML = `<p><b>${esc(stan.email)}</b></p>
        ${a ? `<p>${esc(nazwaProduktu(a) || t('Abonament', 'Subscription'))}: ${a.aktywny ? `${a.status === 'past_due' ? t('płatność nieudana, ponawiamy', 'payment failed, we are retrying') : t('aktywny', 'active')}${a.do ? `, ${t('opłacony do', 'paid until')} ${data(a.do)}` : ''}` : t('nieaktywny', 'inactive')}</p>` : ''}
        <p>${dostep.length ? `${t('Dostęp', 'Access')}: ${dostep.map(esc).join(', ')}.` : t('Na tym adresie nie ma jeszcze kupionych kursów.', 'There are no purchased courses on this address yet.')}</p>
        ${stan.konsultacje ? `<p>${t(`Konsultacje 1 h: do wykorzystania ${stan.konsultacje.zostalo} z ${stan.konsultacje.kupione}`, `1-hour consultations: ${stan.konsultacje.zostalo} of ${stan.konsultacje.kupione} left`)}${stan.konsultacje.zostalo ? t(' · termin: napisz na <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>', ' · to book, write to <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>') : ''}.</p>` : ''}
        ${(stan.odstapienie || []).map(x => `<p class="k-odst">${esc(nazwaProduktu(x))}, ${kwota(x.kwota, x.waluta)}, ${t('kupione', 'bought')} ${data(x.kiedy)}. <button type="button" class="link" data-odstap="${esc(x.id)}">${t('Odstąp od umowy tutaj', 'Withdraw from the contract here')}</button></p>`).join('')}
        <fieldset class="k-zgody"><legend>${t('Zgoda (nieobowiązkowa, możesz ją zmienić w każdej chwili)', 'Consent (optional, you can change it at any time)')}</legend>
          <label class="k-pole"><input type="checkbox" name="newsletter"${z.newsletter ? ' checked' : ''}><span>${t('Newsletter House of EBM: nowe kursy, materiały i oferty', 'House of EBM newsletter: new courses, materials and offers')}</span></label>
          <span class="k-meta" id="kZgodyInfo" role="status"></span></fieldset>
        <p class="k-akcje">${stan.portal ? `<button type="button" class="btn jasny" id="kPortal">${a && a.aktywny ? t('Zarządzaj abonamentem', 'Manage subscription') : t('Płatności i faktury', 'Payments and invoices')}</button>` : ''}<button type="button" class="link" id="kWyl">${t('Wyloguj', 'Sign out')}</button></p>
        <p class="k-meta"><button type="button" class="link" id="kWylWsz">${t('Wyloguj na wszystkich urządzeniach', 'Sign out on all devices')}</button></p>
        <p class="k-meta"><button type="button" class="link" id="kUsun">${t('Usuń konto', 'Delete account')}</button></p>`;
      $('#kWyl', tr).addEventListener('click', () => { zapisz(null); d.close(); trasa(); });
      // Unieważnia wszystkie sesje tego konta (Worker podbija wersję sesji), potem wylogowuje tutaj
      $('#kWylWsz', tr).addEventListener('click', async () => {
        const { status, d: r } = await api('POST', '/api/wyloguj', {});
        if (status !== 200 && status !== 401) return alert(komunikat(r));
        zapisz(null); d.close(); pasek(t('Wylogowano na wszystkich urządzeniach.', 'Signed out on all devices.')); trasa();
      });
      // Potwierdzenie w oknie Konta (zamiast confirm): tekst, przycisk działania i „Anuluj” (wraca do Konta)
      const potwierdz = (tekst, przycisk, dzialanie) => {
        tr.innerHTML = `<p>${tekst}</p><p class="k-akcje"><button type="button" class="btn" id="kTak">${przycisk}</button><button type="button" class="link" id="kNie">${t('Anuluj', 'Cancel')}</button></p><p class="k-info" role="status" hidden></p>`;
        $('#kNie', tr).addEventListener('click', otworzKonto);
        const b = $('#kTak', tr);
        b.addEventListener('click', async () => { b.disabled = true; const blad = await dzialanie(); if (blad) { b.disabled = false; const i = $('.k-info', tr); i.hidden = false; i.textContent = blad; } });
      };
      $('#kUsun', tr).addEventListener('click', () => potwierdz(
        t(`Usunięcie konta jest trwałe. Stracisz dostęp do kursów bezpłatnych i kupionych${dostep.length ? ` (${dostep.map(esc).join(', ')})` : ''}.${a && a.aktywny ? ' Abonament zostanie od razu anulowany.' : ''} Usuniemy też Twój postęp i recenzje. Zostawimy skrócony zapis zakupów i zgód, najdłużej do końca roku, w którym minie 6 lat. Wydane certyfikaty pozostaną ważne.`,
          `Deleting your account is permanent. You will lose access to free and purchased courses${dostep.length ? ` (${dostep.map(esc).join(', ')})` : ''}.${a && a.aktywny ? ' Your subscription will be cancelled immediately.' : ''} We will also delete your progress and reviews. We will keep a shortened record of your purchases and consents, at most until the end of the year in which 6 years have passed. Certificates already issued will remain valid.`),
        t('Usuń konto na stałe', 'Delete account permanently'), async () => {
          const { status, d: r } = await api('POST', '/api/konto/usun', { potwierdz: true });
          if (status !== 200) return komunikat(r);
          zapisz(null); d.close(); pasek(t('Konto usunięte.', 'Account deleted.')); trasa();
        }));
      $$('[data-odstap]', tr).forEach(o => o.addEventListener('click', () => {
        const x = stan.odstapienie.find(y => y.id === o.dataset.odstap);
        potwierdz(t(`Czy na pewno chcesz odstąpić od umowy: ${esc(nazwaProduktu(x))}? Konsultacje z tego zakupu zostaną anulowane, a ${kwota(x.kwota, x.waluta)} zwrócimy w ciągu 14 dni tą samą metodą płatności.`,
            `Are you sure you want to withdraw from the contract: ${esc(nazwaProduktu(x))}? Consultations from this purchase will be cancelled and we will refund ${kwota(x.kwota, x.waluta)} within 14 days using the same payment method.`),
          t('Potwierdzam odstąpienie od umowy', 'I confirm withdrawal from the contract'), async () => {
            const { status, d: r } = await api('POST', '/api/konto/odstap', { zakup: x.id, potwierdz: true });
            if (status !== 200) return komunikat(r);
            zapisz({ ...stan, ...r }); pasek(t('Odstąpienie od umowy przyjęte. Potwierdzenie wysłaliśmy e-mailem.', 'Withdrawal accepted. We have sent a confirmation by e-mail.')); otworzKonto();
          });
      }));
      $$('.k-zgody input', tr).forEach(i => i.addEventListener('change', async () => {
        const info = $('#kZgodyInfo', tr);
        const { status, d: r } = await api('POST', '/api/konto/zgody', { [i.name]: i.checked });
        if (status === 200) { zapisz({ ...stan, ...r }); info.textContent = t('Zapisano.', 'Saved.'); } else { i.checked = !i.checked; info.textContent = komunikat(r); }
      }));
      const p = $('#kPortal', tr);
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
    // Strona angielska (courses/?konsultacje albo kurs EN): teksty i ceny po angielsku; pole o 14 dniach jak w e-mailu EN (zgody-en.md pkt 3)
    const en = jezykStrony() === 'en', T = (pl, ang) => en ? ang : pl;
    d.innerHTML = `<form method="dialog"><button class="zamknij" aria-label="${T('Zamknij', 'Close')}">✕</button></form><h2 id="konsTytul">${T('Konsultacje indywidualne', 'Individual consultations')}</h2>
      <div class="k-tresc"><p>${T('Spotkania on-line po 60 minut: temat i PICO, strategia wyszukiwania, tabela danych, wyniki, sprawdzenie artykułu. Nie musisz kupować kursu. Terminy ustalamy e-mailem; konsultacje wykorzystasz w ciągu 12 miesięcy. Zmiana terminu bezpłatnie do 48 godzin przed spotkaniem (<a href="../regulamin/#konsultacje">Regulamin, § 9</a>).',
        'Online meetings of 60 minutes each: topic and PICO, search strategy, data extraction table, results, checking your article. You do not need to buy a course. We arrange dates by e-mail; you can use the consultations within 12 months. You can change a date free of charge up to 48 hours before the meeting (<a href="../terms/#konsultacje">Terms of Service, § 9</a>).')}</p>
      <div class="k-oferta"><p class="k-meta">${T('Wczytuję cennik…', 'Loading prices…')}</p></div></div>`;
    const el = $('.k-oferta', d);
    pobierzCennik().then(c => {
      if (c && c.sprzedaz === false) { el.innerHTML = `<p class="k-meta">${T('Sprzedaż kursów ruszy w ciągu kilku dni. Jeśli chcesz kupić wcześniej albo dostać wiadomość o starcie, napisz na <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>. Logowanie, darmowe kursy i lekcje z podglądem działają już teraz.', 'Sales will open in a few days. If you want to buy earlier or hear when we start, write to <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>. Sign-in, free courses and preview lessons already work.')}</p>`; return; }
      const u = (c ? c.produkty : []).filter(x => x.rodzaj === 'usluga').sort((a, b) => a.cena - b.cena);
      if (!u.length) { el.innerHTML = `<p class="k-meta">${T('Nie udało się wczytać cennika. Spróbuj za chwilę albo napisz na', 'We could not load the prices. Try again in a moment or write to')} <a href="mailto:info@houseofebm.com">info@houseofebm.com</a>.</p>`; return; }
      el.innerHTML = `<div class="k-opcje">${u.map((x, i) => `<button type="button" class="k-opcja" aria-pressed="${i === 0}" data-kup="${esc(x.id)}"><span class="k-op-nazwa">${esc(nazwaProduktu(x))}</span><span class="k-op-cena">${kwota(x.cena, x.waluta)}</span><span class="k-op-opis">${T('cena końcowa', 'final price')}${x.konsultacje > 1 ? T(` · ${x.konsultacje} spotkań po 60 minut`, ` · ${x.konsultacje} meetings of 60 minutes`) : T(' · 60 minut on-line', ' · 60 minutes online')}</span></button>`).join('')}</div>` +
        (en
          ? `<label class="k-zgoda"><input type="checkbox" name="zgodaUsluga"><span>I want the consultations to start before the end of the 14-day period. I request that the provision of the service begin before the end of the withdrawal period. I acknowledge that if I withdraw from the contract, I will pay for the consultations held up to that moment, and that once all consultations have been held, I will lose the right of withdrawal.</span></label><p class="k-meta">If you do not tick this box, we will schedule your first consultation 14 days after the purchase. Until then you can withdraw from the contract without giving any reason and at no cost.</p><label class="k-zgoda"><input type="checkbox" name="regulamin"><span>I accept the <a href="../terms/" target="_blank" rel="noopener">Terms of Service</a> (the Polish version is binding).</span></label>${dalej('Tick “I accept the Terms of Service” to go to payment.')}`
          : `<label class="k-zgoda"><input type="checkbox" name="zgodaUsluga"><span>Chcę zacząć konsultacje przed upływem 14 dni. Żądam rozpoczęcia świadczenia usługi przed upływem terminu do odstąpienia od umowy. Przyjmuję do wiadomości, że jeśli odstąpię od umowy, zapłacę za konsultacje odbyte do tej chwili, a po odbyciu wszystkich konsultacji stracę prawo odstąpienia od umowy.</span></label><p class="k-meta">Jeśli nie zaznaczysz tego pola, pierwszą konsultację wyznaczymy po 14 dniach od zakupu. Do tego czasu możesz odstąpić od umowy bez podania przyczyny i bez kosztów.</p>${poleRegulaminu()}${dalej('Zaznacz „Akceptuję Regulamin”, żeby przejść do płatności.')}`);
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
  // Przycisk konta w pasku powstaje przed trasą: po zmianie języka kursu napis się odświeża
  if (typeof document.addEventListener === 'function') document.addEventListener('hoebm-jezyk', pokazKonto);
  async function start() {
    pokazKonto();
    if (!API) return;
    const q = new URLSearchParams(location.search), tok = q.get('zaloguj'), s = q.get('kupiono'), kons = q.has('konsultacje');
    if (tok || s || kons) history.replaceState(null, '', location.pathname + location.hash);
    // Komunikaty po powrocie (link logowania, kasa Stripe) w języku kursu z adresu, zanim trasa() go ustawi
    ustawJezyk(/^#\/[\w-]+-en(\/|$)/.test(location.hash) ? 'en' : /^#\/\w/.test(location.hash) ? 'pl' : JEZYK_LISTY);
    if (kons) otworzKonsultacje();
    if (tok) {
      const { status, d } = await api('POST', '/api/zaloguj/link', { t: tok });
      if (status === 200) { zapisz(d); pasek(`${t('Zalogowano', 'Signed in')}: ${d.email}`); } else pasek(komunikat(d));
      return trasa();
    }
    if (s) {
      const { status, d } = await api('POST', '/api/kupiono', { s });
      // Sesję po zakupie Worker daje tylko zalogowanemu kupującemu; zakup bez logowania: link logowania na adres z płatności
      if (status === 200 && d.sesja) { zapisz(d); pasek(t('Dziękujemy! Zakup potwierdzony, kurs jest odblokowany. Potwierdzenie przyjdzie e-mailem.', 'Thank you! Purchase confirmed, the course is unlocked. A confirmation will follow by e-mail.')); }
      else if (status === 200) pasek(t('Dziękujemy! Zakup potwierdzony. Na adres podany przy płatności wysłaliśmy link logowania: kliknij go, żeby otworzyć kurs.', 'Thank you! Purchase confirmed. We have sent a sign-in link to the address used for payment: click it to open the course.'));
      else pasek(komunikat(d));
      return trasa();
    }
    if (stan) { // odśwież uprawnienia (np. po odnowieniu albo anulowaniu abonamentu)
      const { status, d } = await api('GET', '/api/ja');
      if (status === 200) { const przed = JSON.stringify([stan.kursy, stan.wszystkie, stan.abonament, !!stan.admin]); zapisz({ ...stan, ...d, admin: !!d.admin }); if (przed !== JSON.stringify([d.kursy, d.wszystkie, d.abonament, !!d.admin])) trasa(); }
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
  .k-op-naj{text-align:right;opacity:1}.k-op-cena:has(.k-op-okres){white-space:normal}@media (max-width:560px){.k-op-okres{display:block;font-size:12px}}.k-kod-info{margin:0}.k-op-cena s{opacity:.6;font-weight:400;margin-right:4px}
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
