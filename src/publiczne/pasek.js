// Wspólny pasek nad nawigacją: House of EBM · Sports Academy · SURGITOME · O autorze · Portfolio fotograficzne + PL/EN.
// Jeden plik dla wszystkich stron (houseofebm.com i piotrspychalski.pl): zmiana tutaj zmienia pasek wszędzie.
// Użycie, zaraz po <body>:  <script src="https://houseofebm.com/pasek.js" data-strona="ebm|sa|surgitome|autor|foto"></script>
//   data-tryb="aplikacja"   strona na całą wysokość okna: pasek jest przypięty, a strona odejmuje var(--pasek-h, 0px)
//   data-naglowek=".top" data-logo=".brand"   jeden rząd: nagłówek strony (menu, wyszukiwarka, konto) przechodzi do paska, a jego logo
//                           znika, bo zastępuje je podświetlona zakładka. <html> dostaje data-pasek="pelny". Bez skryptu zostaje stary nagłówek.
//   data-telefon="menu"     na telefonie menu strony (same linki) chowa się pod przyciskiem ☰
//   data-telefon="znak"     na telefonie aktywna zakładka to sam znak, bez nazwy (dużo narzędzi w nagłówku, np. kursy)
//   CSS strony: --pasek-tlo, --pasek-tekst (kolory paska; domyślnie papier i fiolet House of EBM)
// Język: pasek czyta <html lang>. Klik PL/EN wysyła zdarzenie „pasek:jezyk” (detail: 'pl' | 'en') na document; strona, która
// sama zmienia język, wywołuje preventDefault(). W pozostałych pasek przechodzi pod adres z <link rel="alternate" hreflang>.
// Wybór języka przechodzi między domenami jako ?lang= dopisywane przy kliknięciu. Bez ciasteczek i bez zewnętrznych plików.
(function () {
  'use strict';
  var ten = document.currentScript, html = document.documentElement;
  if (!ten || document.getElementById('hoebm-pasek')) return;
  var strona = ten.getAttribute('data-strona'), aplikacja = ten.getAttribute('data-tryb') === 'aplikacja', naglowek = ten.getAttribute('data-naglowek'), telefon = ten.getAttribute('data-telefon');
  var KLUCZE = ['hoebm-lang', 'lang', 'surgitome-lang'];   // pod tymi nazwami język zapamiętują poszczególne strony

  function zapisz(l) { KLUCZE.forEach(function (k) { try { localStorage.setItem(k, l); } catch (e) { /* prywatne okno */ } }); }
  var zAdresu = /[?&]lang=(pl|en)(?:&|#|$)/.exec(location.search);
  if (zAdresu) zapisz(zAdresu[1]);

  var STRONY = [
    { id: 'ebm', pl: 'House of EBM', en: 'House of EBM', url: 'https://houseofebm.com/' },
    { id: 'sa', pl: 'Sports Academy', en: 'Sports Academy', url: 'https://houseofebm.com/sports-academy/' },
    { id: 'surgitome', pl: 'SURGITOME', en: 'SURGITOME', url: 'https://houseofebm.com/surgitome/' },
    { id: 'autor', pl: 'O autorze', en: 'About the author', url: 'https://piotrspychalski.pl/', urlPl: 'https://piotrspychalski.pl/pl/' },
    { id: 'foto', pl: 'Portfolio fotograficzne', en: 'Photography portfolio', krPl: 'Fotografia', krEn: 'Photography', url: 'https://piotrspychalski.pl/photography/' }
  ];
  var ZNAKI = {
    ebm: '<svg viewBox="-12 -2 164 164" class="ebm"><path d="M1.100 120.300 70 .2l68.900 120.100 1.100-82.100L70 .1 0 38.200zM71.800 160l67.300-39.300h-138z" fill="currentColor" transform="rotate(119.4 70 80)"/></svg>',
    sa: '<svg viewBox="246 248 588 588"><path d="M535.3 253.900 788.700 679.600l.6.400 3.900-285.300z" fill="#7FA7D9"/><path d="M788.700 679.600 293.300 683.500l254 147.600 242-151.100z" class="saj"/><path d="M287.400 404.600l4.300 278.800 242.400-430.200z" fill="#E0607E"/><path d="M360 648l95-108 50 45 55-145 170 208" fill="none" stroke="currentColor" stroke-width="48" stroke-linejoin="round" stroke-linecap="round"/></svg>',
    surgitome: '<svg viewBox="0 0 32 32" class="sur" fill="none" stroke="currentColor" stroke-width="3"><circle cx="16" cy="16" r="13.500"/><circle cx="16" cy="16" r="6.500" opacity=".65"/><circle cx="16" cy="16" r="2.400" fill="currentColor" stroke="none"/></svg>',
    autor: '<img alt="" width="20" height="20" src="data:image/jpeg;base64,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">',
    foto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M2.500 7h4.600L9 4.200h6L16.900 7h4.600v12.800h-19z"/><circle cx="12" cy="13.200" r="4"/></svg>'
  };
  var CSS = ':host{all:initial;display:block;position:relative;box-sizing:border-box;height:var(--pasek-h);--t:var(--pasek-tlo,#F2F0F1);--k:var(--pasek-tekst,#38305F);--ebm:#1B5996;--sur:#12807C;--saj:#B98FA9}' +
    ':host(.pasek-przypiety){position:fixed;top:env(safe-area-inset-top,0px);left:0;right:0;z-index:30}' +
    ':host(.pasek-ciemny){--ebm:#D9C0CF;--sur:#63CFC6;--saj:#D9C0CF}' +
    '*{box-sizing:border-box}' +
    'nav{display:flex;align-items:stretch;height:100%;padding:0 22px;background:var(--t);color:var(--k);border-bottom:1px solid color-mix(in srgb,var(--k) 20%,var(--t));font:500 13px/1 "IBM Plex Sans","Helvetica Neue",Arial,sans-serif;white-space:nowrap}' +
    'ul{display:flex;gap:4px;margin:0;padding:0;list-style:none;min-width:0}li{display:flex}ul{flex:none}.m{flex:1;min-width:0;display:flex;align-items:stretch;white-space:normal}.w,.p,.h,.q{display:none}' +
    'a{display:flex;align-items:center;gap:7px;padding:0 12px;text-decoration:none;color:color-mix(in srgb,var(--k) 80%,var(--t))}' +
    'a:hover{color:var(--k);background:color-mix(in srgb,var(--k) 6%,var(--t))}' +
    'a[aria-current]{color:var(--k);font-weight:600;background:color-mix(in srgb,var(--k) 11%,var(--t));box-shadow:inset 0 -3px var(--k)}' +
    'svg,img{flex:none;display:block;width:18px;height:18px}img{width:20px;height:20px;border-radius:50%;object-fit:cover}.ebm{color:var(--ebm)}.sur{color:var(--sur)}.saj{fill:var(--saj)}' +
    'b,i{font:inherit}i{display:none}' +
    '.j{display:flex;align-self:center;margin-left:16px;border:1px solid var(--k)}' +
    'button{appearance:none;margin:0;border:0;border-radius:0;background:transparent;color:var(--k);font:600 11px/1 "IBM Plex Mono",ui-monospace,Menlo,monospace;padding:5px 7px;cursor:pointer}' +
    'button[aria-pressed=true]{background:var(--k);color:var(--t)}' +
    ':focus-visible{outline:2px solid #C2185B;outline-offset:-2px}.j :focus-visible{outline-offset:2px}' +
    '@media(max-width:880px){b{display:none}i{display:inline}nav{padding:0 10px 0 0}ul{gap:0}a{padding:0 11px;font-size:12.5px}a:not([aria-current]) span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}svg,img{width:20px;height:20px}.j{margin-left:6px}button{padding:8px 8px}}' +
    '@media(max-width:375px){a{padding:0 8px}}' +
    // Jeden rząd (data-naglowek): menu strony w środku; im węziej, tym więcej samych znaków; telefon: lista stron pod aktywną zakładką
    ':host(.pasek-pelny){position:sticky;top:0;z-index:36}:host(.pasek-pelny.pasek-przypiety){position:fixed;top:env(safe-area-inset-top,0px)}' +
    ':host(.pasek-pelny) nav{position:relative;padding:0 18px 0 12px}:host(.pasek-pelny) .m{padding:0 14px 0 22px}' +
    ':host(.pasek-pelny) ul a{font-size:13.5px}:host(.pasek-pelny) ul a[aria-current]{font-weight:700}' +
    '@media(max-width:1500px){:host(.pasek-pelny) .a a:not([aria-current]){padding:0 9px}:host(.pasek-pelny) .a a:not([aria-current]) span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}}' +
    '@media(max-width:1180px){:host(.pasek-pelny) ul a:not([aria-current]){padding:0 9px}:host(.pasek-pelny) ul a:not([aria-current]) span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}}' +
    '@media(max-width:880px){:host(.pasek-pelny) nav{padding:0 10px 0 0}:host(.pasek-pelny) ul{display:none}:host(.pasek-pelny) .m{padding:0 0 0 8px}:host(.pasek-pelny) .j{margin-left:10px}' +
    ':host(.pasek-pelny) .w{display:flex;align-items:center;gap:7px;flex:none;padding:0 10px 0 12px;font:700 13.5px/1 "IBM Plex Sans","Helvetica Neue",Arial,sans-serif;background:color-mix(in srgb,var(--k) 11%,var(--t));box-shadow:inset 0 -3px var(--k)}' +
    '.w::after{content:"";width:7px;height:7px;margin:-4px 2px 0 1px;border:solid var(--k);border-width:0 2px 2px 0;transform:rotate(45deg)}.w[aria-expanded=true]::after{margin-top:4px;transform:rotate(225deg)}' +
    ':host(.pasek-znak) .w span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}' +
    '.h{display:grid;place-items:center;align-self:center;margin-left:auto;width:36px;height:32px;padding:0;border:1px solid var(--k);font:400 18px/1 "IBM Plex Sans",Arial,sans-serif}.h[aria-expanded=true]{background:var(--k);color:var(--t)}' +
    ':host(.pasek-pelny) .q.otw{display:block;left:auto;right:0}' +
    ':host(.pasek-pelny) .p.otw{display:block;left:0}.p,.q{position:absolute;top:100%;min-width:min(290px,100vw);background:var(--t);border:1px solid color-mix(in srgb,var(--k) 30%,var(--t));border-top:0;box-shadow:0 12px 28px rgba(0,0,0,.2)}' +
    '.p a,.p a:not([aria-current]){height:48px;padding:0 14px;font-size:15px;gap:11px}.p a span,.p a:not([aria-current]) span{position:static;width:auto;height:auto;clip-path:none}.p b{display:inline}.p i{display:none}.p svg,.p img{width:22px;height:22px}.p a[aria-current]{box-shadow:inset 3px 0 var(--k)}}' +
    '@media print{:host{display:none}}';

  // Wysokość paska zna też strona: calc(100dvh - var(--pasek-h, 0px)). Bez paska (brak skryptu) zmiennej nie ma i nic się nie przesuwa.
  var st = document.createElement('style');
  st.textContent = ':root{--pasek-h:34px}@media(max-width:880px){:root{--pasek-h:40px}}@media print{:root{--pasek-h:0px}}' + (naglowek ? ':root[data-pasek]{--pasek-h:46px;--top:var(--pasek-h)}@media(max-width:880px){:root[data-pasek]{--pasek-h:48px}}@media print{:root[data-pasek]{--pasek-h:0px}}' +
    '#hoebm-pasek>*{position:static;flex:1;display:flex;flex-wrap:nowrap;align-items:center;justify-content:flex-end;min-width:0;min-height:0;height:auto;margin:0;padding:0;border:0;background:none;box-shadow:none}' +
    '@media(max-width:880px){#hoebm-pasek>[slot=menu],#hoebm-pasek>[slot=menu] nav{display:block;margin:0}#hoebm-pasek>[slot=menu] nav a{display:block;padding:14px 16px;font-size:15px;border:0}#hoebm-pasek>[slot=menu] nav a+a{border-top:1px solid color-mix(in srgb,currentColor 18%,transparent)}}' +
    (ten.getAttribute('data-logo') ? '#hoebm-pasek ' + ten.getAttribute('data-logo') + '{display:none!important}' : '') : '') + (aplikacja ? ':root{padding-top:calc(var(--pasek-h) + env(safe-area-inset-top,0px))}' : '');
  document.head.appendChild(st);

  var el = document.createElement('div');
  el.id = 'hoebm-pasek';
  if (aplikacja) el.classList.add('pasek-przypiety');
  var cien = el.attachShadow({ mode: 'open' });
  function pozycja(s) { return '<a data-id="' + s.id + '"' + (s.id === strona ? ' aria-current="page"' : '') + '>' + ZNAKI[s.id].replace(/^<svg/, '<svg aria-hidden="true"') + '<span><b></b><i></i></span></a>'; }
  function lista(k, t) { return '<ul class="' + k + '">' + t.map(function (s) { return '<li>' + pozycja(s) + '</li>'; }).join('') + '</ul>'; }
  var tu = STRONY.filter(function (s) { return s.id === strona; })[0] || STRONY[0];
  cien.innerHTML = '<style>' + CSS + '</style><nav>' + (naglowek ? '<button type="button" class="w" aria-expanded="false" aria-controls="p">' + ZNAKI[tu.id].replace(/^<svg/, '<svg aria-hidden="true"') + '<span></span></button>' : '') +
    lista('s', STRONY.slice(0, 3)) + '<div class="m"><slot></slot>' + (telefon === 'menu' ? '<button type="button" class="h" aria-label="Menu" aria-expanded="false" aria-controls="q"><span aria-hidden="true">☰</span></button>' : '') + '</div>' + lista('a', STRONY.slice(3)) +
    '<div class="j" role="group" aria-label="Język / Language"><button type="button" data-l="pl" aria-label="Polski">PL</button><button type="button" data-l="en" aria-label="English">EN</button></div>' +
    (naglowek ? '<div class="p" id="p">' + STRONY.map(pozycja).join('') + '</div>' + (telefon === 'menu' ? '<div class="q" id="q"><slot name="menu"></slot></div>' : '') : '') + '</nav>';
  ten.parentNode.insertBefore(el, ten);
  if (naglowek) {
    el.classList.add('pasek-pelny'); html.setAttribute('data-pasek', 'pelny');
    // Nagłówek jest w kodzie strony niżej: przenoszony od razu, gdy przeglądarka go wczyta (bez mignięcia starego układu)
    var przenies = function () { var h = document.querySelector(naglowek); if (!h) return false; el.appendChild(h);
      if (telefon === 'menu') { var waski = matchMedia('(max-width:880px)'), gdzie = function () { if (waski.matches) h.slot = 'menu'; else h.removeAttribute('slot'); }; gdzie(); waski.addEventListener('change', gdzie); }
      return true; };
    if (telefon === 'znak') el.classList.add('pasek-znak');
    if (!przenies()) {
      var czeka = new MutationObserver(function () { if (przenies()) czeka.disconnect(); });
      czeka.observe(html, { childList: true, subtree: true });
      document.addEventListener('DOMContentLoaded', function () { czeka.disconnect(); });
    }
    // Rozwijane listy (telefon): ▾ strony, ☰ menu tej strony; zamyka Escape i każde kliknięcie poza przyciskiem
    var rozwijane = [['.w', '.p'], ['.h', '.q']].map(function (x) { return x.map(function (y) { return cien.querySelector(y); }); }).filter(function (x) { return x[0]; });
    var rozwin = function (x, tak) { x[1].classList.toggle('otw', tak); x[0].setAttribute('aria-expanded', String(tak)); };
    document.addEventListener('click', function (e) { var t = e.composedPath(); rozwijane.forEach(function (x) { rozwin(x, t.indexOf(x[0]) > -1 && !x[1].classList.contains('otw')); }); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') rozwijane.forEach(function (x) { if (x[1].classList.contains('otw')) { rozwin(x, false); x[0].focus(); } }); });
  }

  var linki = [].slice.call(cien.querySelectorAll('a')), guziki = [].slice.call(cien.querySelectorAll('.j button'));
  function ta(a) { return STRONY.filter(function (s) { return s.id === a.getAttribute('data-id'); })[0]; }
  function jezyk() { return /^pl/i.test(html.lang) ? 'pl' : 'en'; }
  function adres(s, l) { return l === 'pl' && s.urlPl || s.url; }
  function odswiez() {
    var l = jezyk();
    cien.querySelector('nav').setAttribute('aria-label', l === 'pl' ? 'Strony House of EBM i autora' : 'House of EBM and author sites');
    var wn = cien.querySelector('.w span'); if (wn) { wn.textContent = (l === 'pl' ? tu.krPl : tu.krEn) || tu[l]; wn.parentNode.setAttribute('aria-label', tu[l] + (l === 'pl' ? ': pokaż wszystkie strony' : ': show all sites')); }
    linki.forEach(function (a) { var s = ta(a); a.href = adres(s, l); a.title = s[l]; a.querySelector('b').textContent = s[l]; a.querySelector('i').textContent = (l === 'pl' ? s.krPl : s.krEn) || s[l]; });
    guziki.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.l === l)); });
  }
  // Ciemne tło paska (portfolio, ciemny motyw SURGITOME) = jaśniejsze znaki
  function kolory() {
    var m = /rgba?\((\d+)\D+(\d+)\D+(\d+)/.exec(getComputedStyle(cien.querySelector('nav')).backgroundColor);
    el.classList.toggle('pasek-ciemny', !!m && (m[1] * 299 + m[2] * 587 + m[3] * 114) / 1000 < 110);
  }
  // Język i źródło ruchu dopisane dopiero przy kliknięciu: w kodzie strony zostają czyste adresy.
  // ?ref= czyta GoatCounter strony docelowej (kolumna „Referrers”), np. surgitome = wejście z SURGITOME.
  // Dotyczy zakładek i każdego linku w treści, który prowadzi do innej z naszych stron.
  var ZRODLO = { ebm: 'houseofebm', sa: 'sports-academy', surgitome: 'surgitome', autor: 'o-autorze', foto: 'fotografia' };
  function dokad(u) {
    if (/(^|\.)piotrspychalski\.pl$/.test(u.hostname)) return /^\/surgitome(\/|$)/.test(u.pathname) ? (/^\/surgitome\/(study|admin)/.test(u.pathname) ? null : 'surgitome') : /^\/photography(\/|$)/.test(u.pathname) ? 'foto' : 'autor';
    if (!/(^|\.)houseofebm\.com$/.test(u.hostname) && u.host !== location.host) return null;
    return /^\/surgitome(\/|$)/.test(u.pathname) ? 'surgitome' : /^\/sports-academy(\/|$)/.test(u.pathname) ? 'sa' : /(^|\.)houseofebm\.com$/.test(u.hostname) || strona === 'ebm' || strona === 'sa' || strona === 'surgitome' ? 'ebm' : strona;
  }
  function zeZrodlem(adr) {
    var u; try { u = new URL(adr, location.href); } catch (e) { return adr; }
    var cel = /^https?:$/.test(u.protocol) ? dokad(u) : null;
    if (!cel || cel === strona || !ZRODLO[strona] || u.searchParams.has('ref')) return adr;
    u.searchParams.set('ref', ZRODLO[strona]); return u.href;
  }
  function zakladka(e) {
    var a = e.target.closest && e.target.closest('a'), s = a && ta(a), l = jezyk(); if (!s || e.button === 2) return;   // bez s: link z menu strony (slot); prawy przycisk: kopiowany adres zostaje czysty
    a.href = zeZrodlem(adres(s, l) + '?lang=' + l); setTimeout(odswiez, 1500);
  }
  ['pointerdown', 'click', 'auxclick'].forEach(function (z) { cien.addEventListener(z, zakladka, true); });
  ['click', 'auxclick'].forEach(function (z) {
    document.addEventListener(z, function (e) {
      var a = e.button !== 2 && e.target.closest && e.target.closest('a[href]'); if (!a) return;
      var stary = a.getAttribute('href'), nowy = zeZrodlem(a.href);
      if (nowy !== a.href) { a.href = nowy; setTimeout(function () { a.setAttribute('href', stary); }, 1500); }
    }, true);
  });

  function zmien(l) {
    if (l === jezyk()) return;
    zapisz(l);
    if (!document.dispatchEvent(new CustomEvent('pasek:jezyk', { detail: l, cancelable: true }))) return odswiez();
    var alt = document.querySelector('link[rel="alternate"][hreflang="' + l + '"]');
    var cel = alt ? new URL(alt.href) : new URL(adres(STRONY.filter(function (s) { return s.id === strona; })[0] || STRONY[0], l));
    if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) cel = new URL(cel.pathname + cel.search, location.origin);   // podgląd na komputerze
    cel.searchParams.set('lang', l);
    location.href = cel.href;
  }
  guziki.forEach(function (b) { b.addEventListener('click', function () { zmien(b.dataset.l); }); });

  odswiez(); kolory();
  new MutationObserver(function () { odswiez(); kolory(); }).observe(html, { attributes: true, attributeFilter: ['lang', 'data-theme', 'class'] });
  if (window.matchMedia) { var mq = matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', kolory); }
  // Po wczytaniu ?lang= jest już zapamiętany, a ?ref= policzony: znikają z paska adresu (kolejne odsłony i skopiowany adres bez źródła)
  function usun(k) { if (!window.history.replaceState) return; var u = new URL(location.href); if (u.searchParams.has(k)) { u.searchParams.delete(k); history.replaceState(history.state, '', u); } }
  addEventListener('load', function () {
    kolory();
    if (zAdresu) usun('lang');
    var r = new URLSearchParams(location.search).get('ref');
    if (!Object.keys(ZRODLO).some(function (k) { return ZRODLO[k] === r; })) return;
    var poChwili = function () { if (document.visibilityState === 'hidden') return; document.removeEventListener('visibilitychange', poChwili); setTimeout(function () { usun('ref'); }, 2000); };   // GoatCounter liczy dopiero widoczną kartę
    document.addEventListener('visibilitychange', poChwili); poChwili();
  });
})();
