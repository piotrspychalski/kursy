// Wideo: Bunny Stream (gdy jest id filmu i biblioteka w content/site.json), plik lokalny (podgląd na tym komputerze)
// albo zaślepka „w przygotowaniu”. Oba odtwarzacze obsługuje podlaczWideo w ten sam sposób: wznawianie od zapisanego
// miejsca, zaliczenie lekcji po obejrzeniu 90% filmu, skróty klawiszowe. Bunny przez Player.js (postMessage, bez
// dodatkowej biblioteki): https://github.com/embedly/player.js/blob/master/SPEC.rst
const WIDEO = {
  bunnyEmbed: 'https://iframe.mediadelivery.net/embed/',
  zalicz: 0.9,  // obejrzana część filmu, od której lekcja jest ukończona
  wznowOd: 15,  // nie wznawiaj, gdy zapisane miejsce jest bliżej niż 15 s od początku…
  wznowDo: 20,  // …albo 20 s od końca
  zapisCo: 5,   // zapis miejsca co 5 s odtwarzania (i przy pauzie, wyjściu z lekcji, zamknięciu karty)
  tempa: [0.75, 1, 1.25, 1.5, 1.75, 2],
};

function zrodloWideo(k, id) {
  const m = (k.media || {})[id];
  if (m && m.bunny && KATALOG.bunnyLibrary) return { bunny: m.bunny, token: m.token, expires: m.expires };
  if (m && m.file) return { file: m.file };
  return null;
}

// Miejsce zapamiętuje strona (localStorage kursu), nie odtwarzacz Bunny, więc rememberPosition=false, a start przez t=.
// auth = {token, expires} z k.media[id] (płatne filmy przy włączonym token auth w Bunny; dopisuje je konto po zakupie)
function bunnyUrl(guid, start, auth) {
  const q = new URLSearchParams({ autoplay: 'false', preload: 'true', responsive: 'true', rememberPosition: 'false' });
  if (start) q.set('t', String(Math.floor(start)));
  if (auth && auth.token) { q.set('token', auth.token); if (auth.expires) q.set('expires', String(auth.expires)); }
  return `${WIDEO.bunnyEmbed}${encodeURIComponent(KATALOG.bunnyLibrary)}/${encodeURIComponent(guid)}?${q}`;
}

const bunnyIframe = (url, tytul) => `<iframe src="${esc(url)}" title="${esc(tytul)}" allow="accelerometer; gyroscope; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
const zaslepka = () => `<div class="brak"><div><b>${t('Wideo w przygotowaniu', 'Video coming soon')}</b>${t('Film do tej lekcji przenosimy na nowy serwer.', 'The video for this lesson will be added soon.')}</div></div>`;

// Wstawia film lekcji do el i zwraca sterowanie dla skrótów klawiszowych (albo null, gdy filmu jeszcze nie ma)
function podlaczWideo(k, l, el, zapisane) {
  const z = zrodloWideo(k, l.id);
  if (!z) { el.innerHTML = zaslepka(); return null; }
  const st = { teraz: 0, dl: l.duration || 0, pauza: true, grano: false, ostZapis: 0, zaliczono: false };
  const wznowic = d => zapisane >= WIDEO.wznowOd && !(d && zapisane > d - WIDEO.wznowDo);

  const zapiszMiejsce = () => {
    if (!st.grano) return; // film nieruszony: nie nadpisuj zapisanego miejsca
    st.ostZapis = st.teraz;
    const s = st.teraz, d = st.dl;
    Postep.pozycja(k.slug, l.id, s < WIDEO.wznowOd || (d && s > d - WIDEO.wznowDo) ? null : s);
  };
  const naCzas = (s, d) => {
    st.teraz = s; st.grano = true;
    if (d) st.dl = d;
    if (Math.abs(s - st.ostZapis) >= WIDEO.zapisCo) zapiszMiejsce();
    if (!st.zaliczono && st.dl && s >= WIDEO.zalicz * st.dl) {
      st.zaliczono = true;
      if (!Postep.wczytaj(k.slug).done.includes(l.id)) { Postep.ukoncz(k.slug, l.id); odswiezZnaki(k, l); }
    }
  };
  const koniec = () => { naCzas(st.dl || st.teraz, st.dl); Postep.pozycja(k.slug, l.id, null); };
  const wznow = $('#wznow');
  const pokazWznow = (s, skocz) => {
    if (!wznow) return;
    wznow.innerHTML = `${t('Wznowiono od', 'Resumed from')} ${czas(s)} · <button type="button" class="link">${t('od początku', 'start over')}</button>`;
    wznow.hidden = false;
    $('button', wznow).addEventListener('click', () => { skocz(0); wznow.hidden = true; });
  };

  let ster;
  if (z.file) {
    el.innerHTML = `<video controls preload="metadata" playsinline src="${esc(z.file)}"></video>`;
    const v = $('video', el);
    const doZakresu = s => Math.max(0, Math.min(s, (v.duration || Infinity) - 0.5));
    v.addEventListener('loadedmetadata', () => {
      st.dl = v.duration;
      v.playbackRate = +Ustawienia.wczytaj().tempo || 1;
      if (wznowic(v.duration)) { v.currentTime = zapisane; pokazWznow(zapisane, s => { v.currentTime = s; }); }
    }, { once: true });
    v.addEventListener('timeupdate', () => { if (v.readyState) naCzas(v.currentTime, v.duration); });
    v.addEventListener('play', () => { st.pauza = false; });
    v.addEventListener('pause', () => { st.pauza = true; zapiszMiejsce(); });
    v.addEventListener('ended', koniec);
    v.addEventListener('ratechange', () => Ustawienia.ustaw('tempo', v.playbackRate));
    ster = {
      graj: () => (v.paused ? v.play() : v.pause()),
      przesun: d => { v.currentTime = doZakresu(v.currentTime + d); napis(el, `${d > 0 ? '+' : '−'}${Math.abs(d)} s`); },
      tempo: d => {
        const i = WIDEO.tempa.findIndex(t => t >= v.playbackRate - 1e-6);
        v.playbackRate = WIDEO.tempa[Math.max(0, Math.min(WIDEO.tempa.length - 1, (i < 0 ? WIDEO.tempa.length - 1 : i) + d))];
        napis(el, `${JEZYK === 'en' ? v.playbackRate : String(v.playbackRate).replace('.', ',')}×`);
      },
      wycisz: () => { v.muted = !v.muted; napis(el, v.muted ? t('wyciszone', 'muted') : t('dźwięk', 'sound on')); },
      pelny: () => (document.fullscreenElement ? document.exitFullscreen() : (v.requestFullscreen || v.webkitEnterFullscreen).call(v)),
    };
  } else {
    if (wznowic(st.dl)) st.teraz = zapisane;
    el.innerHTML = bunnyIframe(bunnyUrl(z.bunny, st.teraz, z), `${t('Wideo', 'Video')}: ${l.title}`);
    const f = $('iframe', el), origin = new URL(WIDEO.bunnyEmbed).origin;
    const wyslij = (method, value, listener) => f.contentWindow && f.contentWindow.postMessage(
      JSON.stringify({ context: 'player.js', version: '0.0.11', method, value, listener }), origin);
    let gotowy = false;
    const naWiadomosc = e => {
      if (e.source !== f.contentWindow || e.origin !== origin) return;
      let d = e.data;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch (x) { return; } }
      if (!d || d.context !== 'player.js') return;
      if (d.event === 'ready' && !gotowy) { gotowy = true; ['timeupdate', 'play', 'pause', 'ended'].forEach(ev => wyslij('addEventListener', ev, 'kursy-' + ev)); }
      else if (d.event === 'timeupdate' && d.value) naCzas(+d.value.seconds || 0, +d.value.duration || 0);
      else if (d.event === 'play') st.pauza = false;
      else if (d.event === 'pause') { st.pauza = true; zapiszMiejsce(); }
      else if (d.event === 'ended') koniec();
    };
    window.addEventListener('message', naWiadomosc);
    const skocz = s => { wyslij('setCurrentTime', Math.max(0, s)); st.teraz = Math.max(0, s); };
    if (st.teraz) pokazWznow(st.teraz, skocz);
    ster = {
      graj: () => wyslij(st.pauza ? 'play' : 'pause'),
      przesun: d => { skocz(st.teraz + d); napis(el, `${d > 0 ? '+' : '−'}${Math.abs(d)} s`); },
    };
    const stare = sprzatnij;
    sprzatnij = () => { window.removeEventListener('message', naWiadomosc); if (stare) stare(); };
  }
  // Zapis także przy ukryciu karty (telefon: przełączenie aplikacji, zamknięcie karty), bez odpinania odtwarzacza
  const naUkrycie = () => { if (document.visibilityState === 'hidden') zapiszMiejsce(); };
  document.addEventListener('visibilitychange', naUkrycie);
  const poprzednie = sprzatnij;
  sprzatnij = () => { zapiszMiejsce(); document.removeEventListener('visibilitychange', naUkrycie); if (poprzednie) poprzednie(); };
  return ster;
}

// Krótki napis na filmie po skrócie klawiszowym (+5 s, 1,5×, wyciszone)
function napis(el, tekst) {
  let n = $('.napis', el);
  if (!n) { n = document.createElement('span'); n.className = 'napis'; n.setAttribute('aria-live', 'polite'); el.appendChild(n); }
  n.textContent = tekst; n.classList.add('widac');
  clearTimeout(n._t); n._t = setTimeout(() => n.classList.remove('widac'), 900);
}

// Krótkie filmy wplecione w tekst lekcji (<video class="wplecione" data-media="…">)
function wplecioneWideo(k, el) {
  $$('video.wplecione[data-media]', el).forEach(v => {
    const z = zrodloWideo(k, v.dataset.media);
    if (z && z.file) { v.src = z.file; v.controls = true; v.preload = 'metadata'; v.playsInline = true; }
    else if (z && z.bunny) { const f = document.createElement('div'); f.className = 'wideo'; f.innerHTML = bunnyIframe(bunnyUrl(z.bunny, 0, z), t('Wideo w lekcji', 'Video in the lesson')); v.replaceWith(f); }
    else v.replaceWith(Object.assign(document.createElement('p'), { className: 'brak-wideo', textContent: t('Krótki film do tej części lekcji jest w przygotowaniu.', 'A short video for this part of the lesson is coming soon.') }));
  });
}
