// Zgłaszanie uwag (jak w SURGITOME): przycisk z dymkiem w górnym pasku → formularz → Web3Forms → e-mail do autora.
// Klucz Web3Forms (content/site.json: "uwagiKlucz") jest publiczny z założenia: pozwala tylko wysłać wiadomość
// na adres przypisany do klucza; adresu nie ma na stronie. Bez klucza albo przy błędzie: zapasowo program pocztowy.
const UWAGI = (() => {
  const URL_W3F = 'https://api.web3forms.com/submit', MAIL = 'info@houseofebm.com';
  const okMail = s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

  // Gdzie jest kursant: kurs, lekcja, urządzenie, adres i czas (dołączane do każdej uwagi)
  function kontekst() {
    let czesci = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    try { czesci = czesci.map(decodeURIComponent); } catch (e) { /* uszkodzony adres: uwagę i tak da się wysłać */ }
    const [slug, id] = czesci;
    const k = slug ? KURSY.dane[slug] : null, l = k && id ? k.lekcje.find(x => x.id === id) : null;
    const gdzie = k ? k.title + (l ? ` · ${l.id} ${l.title}` : '') : (slug ? slug : t('Katalog kursów', 'Course catalogue'));
    return { gdzie, url: location.href, czas: new Date().toISOString(),
      urzadzenie: `${matchMedia('(max-width: 860px)').matches ? 'telefon' : 'komputer'}, ${innerWidth}×${innerHeight}` };
  }
  const temat = c => `Kursy HoEBM — uwaga: ${c.gdzie}`;
  const mailto = (msg, c) => `mailto:${MAIL}?subject=${encodeURIComponent(temat(c))}&body=${encodeURIComponent(`${msg}\n\n— ${c.gdzie}\n${c.urzadzenie}\n${c.url}`)}`;

  let d = null, zamykanie = 0;
  function okno() {
    if (d && d.dataset.jezyk === JEZYK) return d;
    if (d) d.remove();
    d = document.createElement('dialog');
    d.dataset.jezyk = JEZYK;
    d.id = 'uwagi'; d.className = 'uwagi'; d.setAttribute('aria-labelledby', 'uwagiTytul');
    d.innerHTML = `<form class="uw-form" novalidate>
      <h2 id="uwagiTytul">${t('Zgłoś uwagę', 'Send feedback')}</h2>
      <p class="wsk">${t('Błąd w treści, literówka, niedziałający film albo pomysł. Uwaga trafi do autora kursu.', 'An error in the content, a typo, a video that does not play, or an idea. Your note goes to the course author.')}</p>
      <label class="uw-et" for="uwTresc">${t('Treść uwagi', 'Your feedback')}</label>
      <textarea id="uwTresc" rows="5" maxlength="4000" required></textarea>
      <label class="uw-et" for="uwMail">${t('E-mail do odpowiedzi', 'E-mail for a reply')} <span class="wsk">(${t('opcjonalnie', 'optional')})</span></label>
      <input id="uwMail" type="email" autocomplete="email" maxlength="200">
      <input id="uwPulapka" type="text" tabindex="-1" autocomplete="off" aria-hidden="true" class="uw-pulapka">
      <p class="wsk">${t('Dołączony kontekst', 'Attached context')}: <span id="uwKontekst"></span></p>
      <p class="uw-stan" id="uwStan" role="status" aria-live="polite"></p>
      <div class="uw-przyciski"><button class="btn jasny" type="button" id="uwAnuluj">${t('Anuluj', 'Cancel')}</button><button class="btn" type="submit" id="uwWyslij">${t('Wyślij', 'Send')}</button></div>
    </form>`;
    d.addEventListener('click', e => { if (e.target === d) d.close(); }); // klik w tło zamyka
    $('#uwAnuluj', d).addEventListener('click', () => d.close());
    $('form', d).addEventListener('submit', wyslij);
    document.body.appendChild(d);
    return d;
  }
  function stan(tekst, klasa, link) {
    const s = $('#uwStan', d);
    s.className = 'uw-stan' + (klasa ? ' ' + klasa : ''); s.textContent = tekst;
    if (link) { const a = document.createElement('a'); a.href = link; a.textContent = t('Wyślij z programu pocztowego', 'Send from your e-mail app'); s.append(' ', a); }
  }
  function pokaz() {
    clearTimeout(zamykanie);
    okno();
    $('#uwKontekst', d).textContent = kontekst().gdzie;
    stan(''); $('#uwWyslij', d).disabled = false;
    if (!d.open) d.showModal();
    $('#uwTresc', d).focus();
  }
  async function wyslij(e) {
    e.preventDefault();
    let msg = $('#uwTresc', d).value.trim(), mail = $('#uwMail', d).value.trim();
    const c = kontekst();
    if (!msg) { stan(t('Wpisz treść uwagi.', 'Enter your feedback.'), 'zle'); $('#uwTresc', d).focus(); return; }
    if ($('#uwPulapka', d).value) { stan(t('Dziękuję, uwaga wysłana.', 'Thank you, your feedback has been sent.'), 'ok'); return; } // pułapka na boty
    // W polu e-mail coś, co nie jest adresem: dopisz na końcu uwagi (Web3Forms odrzuciłby zły adres jako spam)
    if (mail && !okMail(mail)) { msg += ' ' + mail; mail = ''; }
    if (!KATALOG.uwagi) { stan(t('Wysyłka z formularza nie jest jeszcze włączona.', 'Sending from this form is not enabled yet.'), 'zle', mailto(msg, c)); return; }
    const dane = { access_key: KATALOG.uwagi, subject: temat(c), from_name: 'Kursy House of EBM', botcheck: false,
      'Uwaga': msg, 'Kurs / lekcja': c.gdzie, 'Urządzenie': c.urzadzenie, 'Adres strony': c.url, 'Czas (UTC)': c.czas };
    if (mail) { dane.email = mail; dane.replyto = mail; }
    const b = $('#uwWyslij', d); b.disabled = true; stan(t('Wysyłanie…', 'Sending…'));
    try {
      const r = await fetch(URL_W3F, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(dane) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.success === true) {
        stan(t('Dziękuję, uwaga wysłana.', 'Thank you, your feedback has been sent.'), 'ok'); $('#uwTresc', d).value = '';
        zamykanie = setTimeout(() => { if (d.open) d.close(); }, 1800);
        return;
      }
      throw new Error(j.message || '');
    } catch (err) {
      b.disabled = false;
      stan(t('Nie udało się wysłać.', 'Could not send.') + (err.message && !(err instanceof TypeError) ? ` (${String(err.message).slice(0, 120)})` : ''), 'zle', mailto(msg, c));
    }
  }

  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return { kontekst };
  const btn = document.createElement('button');
  btn.type = 'button'; btn.id = 'uwagiBtn'; btn.className = 'uwagi-btn'; const opisz = () => { btn.title = t('Zgłoś uwagę', 'Send feedback'); btn.setAttribute('aria-label', btn.title); };
  opisz(); document.addEventListener('hoebm-jezyk', opisz);
  btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8 8.5h8M8 12h5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  btn.addEventListener('click', pokaz);
  const top = $('header.top');
  if (top) top.appendChild(btn);
  const css = document.createElement('style');
  css.textContent = `.uwagi-btn{flex:none;display:inline-grid;place-items:center;width:34px;height:34px;padding:0;border:1.5px solid var(--ink);background:transparent;color:var(--ink);cursor:pointer}
  .uwagi-btn:hover{background:var(--ink);color:#fff}.uwagi-btn svg{width:20px;height:20px}
  dialog.uwagi{border:2px solid var(--ink);background:var(--paper);color:var(--ink-2);padding:22px 26px 18px;width:min(520px,calc(100vw - 32px));max-height:calc(100dvh - 32px);overflow:auto;box-sizing:border-box}
  dialog.uwagi::backdrop{background:rgba(56,48,95,.28)}dialog.uwagi .wsk{font-size:13px;color:var(--muted)}.uw-form{display:grid;gap:6px}.uw-form h2{margin:0 0 4px}.uw-form .wsk{margin:0 0 6px}
  .uw-et{font:600 14px var(--sans);color:var(--ink)}.uw-form textarea,.uw-form input{font:400 16px/1.4 var(--sans);border:1.5px solid var(--hair);background:#fff;padding:8px 10px;width:100%;box-sizing:border-box}
  .uw-form textarea:focus,.uw-form input:focus{outline:2px solid var(--ink);outline-offset:0}
  .uw-pulapka{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}
  .uw-stan{margin:0;min-height:1.2em;font-size:14px}.uw-stan.ok{color:var(--ink);font-weight:700}.uw-stan.zle{color:var(--blood)}
  .uw-przyciski{display:flex;justify-content:flex-end;gap:10px;margin-top:6px}
  @media (max-width:480px){.top .bar{display:none}.uwagi-btn{width:32px;height:32px}dialog.uwagi{padding:16px 16px 14px}}`;
  document.head.appendChild(css);
  return { kontekst, pokaz };
})();
