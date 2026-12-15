// Wspólny pasek nad nawigacją: House of EBM · Sports Academy · SURGITOME · O autorze · Portfolio fotograficzne + PL/EN.
// Jeden plik dla wszystkich stron (houseofebm.com i piotrspychalski.pl): zmiana tutaj zmienia pasek wszędzie.
// Użycie, zaraz po <body>:  <script src="https://houseofebm.com/pasek.js" data-strona="ebm|sa|surgitome|autor|foto"></script>
//   data-tryb="aplikacja"   strona na całą wysokość okna: pasek jest przypięty, a strona odejmuje var(--pasek-h, 0px)
//   CSS strony: --pasek-tlo, --pasek-tekst (kolory paska; domyślnie papier i fiolet House of EBM)
// Język: pasek czyta <html lang>. Klik PL/EN wysyła zdarzenie „pasek:jezyk” (detail: 'pl' | 'en') na document; strona, która
// sama zmienia język, wywołuje preventDefault(). W pozostałych pasek przechodzi pod adres z <link rel="alternate" hreflang>.
// Wybór języka przechodzi między domenami jako ?lang= dopisywane przy kliknięciu. Bez ciasteczek i bez zewnętrznych plików.
(function () {
  'use strict';
  var ten = document.currentScript, html = document.documentElement;
  if (!ten || document.getElementById('hoebm-pasek')) return;
  var strona = ten.getAttribute('data-strona'), aplikacja = ten.getAttribute('data-tryb') === 'aplikacja';
  var KLUCZE = ['hoebm-lang', 'lang', 'surgitome-lang'];   // pod tymi nazwami język zapamiętują poszczególne strony

  function zapisz(l) { KLUCZE.forEach(function (k) { try { localStorage.setItem(k, l); } catch (e) { /* prywatne okno */ } }); }
  var zAdresu = /[?&]lang=(pl|en)(?:&|#|$)/.exec(location.search);
  if (zAdresu) zapisz(zAdresu[1]);

  var STRONY = [
    { id: 'ebm', pl: 'House of EBM', en: 'House of EBM', url: 'https://houseofebm.com/' },
    { id: 'sa', pl: 'Sports Academy', en: 'Sports Academy', url: 'https://houseofebm.com/sports-academy/' },
    { id: 'surgitome', pl: 'SURGITOME', en: 'SURGITOME', url: 'https://piotrspychalski.pl/surgitome/' },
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
    ':host(.przypiety){position:fixed;top:env(safe-area-inset-top,0px);left:0;right:0;z-index:30}' +
    ':host(.ciemny){--ebm:#D9C0CF;--sur:#63CFC6;--saj:#D9C0CF}' +
    '*{box-sizing:border-box}' +
    'nav{display:flex;align-items:stretch;height:100%;padding:0 22px;background:var(--t);color:var(--k);border-bottom:1px solid color-mix(in srgb,var(--k) 20%,var(--t));font:500 13px/1 "IBM Plex Sans","Helvetica Neue",Arial,sans-serif;white-space:nowrap}' +
    'ul{display:flex;flex:1;gap:4px;margin:0;padding:0;list-style:none;min-width:0}li{display:flex}li:nth-child(4){margin-left:auto}' +
    'a{display:flex;align-items:center;gap:7px;padding:0 12px;text-decoration:none;color:color-mix(in srgb,var(--k) 80%,var(--t))}' +
    'a:hover{color:var(--k);background:color-mix(in srgb,var(--k) 6%,var(--t))}' +
    'a[aria-current]{color:var(--k);font-weight:600;background:color-mix(in srgb,var(--k) 11%,var(--t));box-shadow:inset 0 -3px var(--k)}' +
    'svg,img{flex:none;display:block;width:18px;height:18px}img{width:20px;height:20px;border-radius:50%;object-fit:cover}.ebm{color:var(--ebm)}.sur{color:var(--sur)}.saj{fill:var(--saj)}' +
    'b,i{font:inherit}i{display:none}' +
    '.j{display:flex;align-self:center;margin-left:16px;border:1px solid var(--k)}' +
    'button{appearance:none;margin:0;border:0;border-radius:0;background:transparent;color:var(--k);font:600 11px/1 "IBM Plex Mono",ui-monospace,Menlo,monospace;padding:5px 7px;cursor:pointer}' +
    'button[aria-pressed=true]{background:var(--k);color:var(--t)}' +
    ':focus-visible{outline:2px solid #C2185B;outline-offset:-2px}.j :focus-visible{outline-offset:2px}' +
    '@media(max-width:880px){b{display:none}i{display:inline}nav{padding:0 10px 0 0}ul{gap:0}li:nth-child(4){margin-left:0}a{padding:0 11px;font-size:12.5px}a:not([aria-current]) span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}svg,img{width:20px;height:20px}.j{margin-left:6px}button{padding:8px 8px}}' +
    '@media(max-width:375px){a{padding:0 8px}}' +
    '@media print{:host{display:none}}';

  // Wysokość paska zna też strona: calc(100dvh - var(--pasek-h, 0px)). Bez paska (brak skryptu) zmiennej nie ma i nic się nie przesuwa.
  var st = document.createElement('style');
  st.textContent = ':root{--pasek-h:34px}@media(max-width:880px){:root{--pasek-h:40px}}@media print{:root{--pasek-h:0px}}' + (aplikacja ? ':root{padding-top:calc(var(--pasek-h) + env(safe-area-inset-top,0px))}' : '');
  document.head.appendChild(st);

  var el = document.createElement('div');
  el.id = 'hoebm-pasek';
  if (aplikacja) el.classList.add('przypiety');
  var cien = el.attachShadow({ mode: 'open' });
  cien.innerHTML = '<style>' + CSS + '</style><nav><ul>' + STRONY.map(function (s) {
    return '<li><a data-id="' + s.id + '"' + (s.id === strona ? ' aria-current="page"' : '') + '>' + ZNAKI[s.id].replace(/^<svg/, '<svg aria-hidden="true"') + '<span><b></b><i></i></span></a></li>';
  }).join('') + '</ul><div class="j" role="group" aria-label="Język / Language"><button type="button" data-l="pl" aria-label="Polski">PL</button><button type="button" data-l="en" aria-label="English">EN</button></div></nav>';
  ten.parentNode.insertBefore(el, ten);

  var linki = [].slice.call(cien.querySelectorAll('a')), guziki = [].slice.call(cien.querySelectorAll('button'));
  function jezyk() { return /^pl/i.test(html.lang) ? 'pl' : 'en'; }
  function adres(s, l) { return l === 'pl' && s.urlPl || s.url; }
  function odswiez() {
    var l = jezyk();
    cien.querySelector('nav').setAttribute('aria-label', l === 'pl' ? 'Strony House of EBM i autora' : 'House of EBM and author sites');
    linki.forEach(function (a, i) { var s = STRONY[i]; a.href = adres(s, l); a.title = s[l]; a.querySelector('b').textContent = s[l]; a.querySelector('i').textContent = (l === 'pl' ? s.krPl : s.krEn) || s[l]; });
    guziki.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.l === l)); });
  }
  // Ciemne tło paska (portfolio, ciemny motyw SURGITOME) = jaśniejsze znaki
  function kolory() {
    var m = /rgba?\((\d+)\D+(\d+)\D+(\d+)/.exec(getComputedStyle(cien.querySelector('nav')).backgroundColor);
    el.classList.toggle('ciemny', !!m && (m[1] * 299 + m[2] * 587 + m[3] * 114) / 1000 < 110);
  }
  // Język dopisany dopiero przy kliknięciu: w kodzie strony zostają czyste adresy
  function zJezykiem(e) {
    var a = e.target.closest && e.target.closest('a'); if (!a) return;
    var l = jezyk(); a.href = adres(STRONY[linki.indexOf(a)], l) + '?lang=' + l;
  }
  ['pointerdown', 'click', 'auxclick'].forEach(function (z) { cien.addEventListener(z, zJezykiem, true); });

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
  // Po wczytaniu ?lang= jest już zapamiętany, więc znika z paska adresu
  addEventListener('load', function () {
    kolory();
    if (!zAdresu || !window.history.replaceState) return;
    var u = new URL(location.href); u.searchParams.delete('lang'); history.replaceState(history.state, '', u);
  });
})();
