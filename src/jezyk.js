// Wejście pod polski adres z przeglądarki w innym języku niż polski: strona otwiera się po angielsku.
// Jedna reguła dla odtwarzacza (build.js dokleja ją przed src/app/) oraz dla stron regulamin i prywatnosc (skrypt w <head>).
// Wybór PL/EN z paska (hoebm-lang) i ?lang= są ważniejsze niż język przeglądarki. Bez zmiany języka zostają: adresy
// z parametrami działania (?zaloguj=, ?kupiono=, …) oraz roboty wyszukiwarek, bo Googlebot przedstawia się jako en-US
// i polskie strony wypadłyby z wyników.
function wolnaAngielska() {
  try {
    if ([...new URLSearchParams(location.search).keys()].some(k => !/^(utm_\w+|ref|fbclid|gclid|igshid|igsh|ttclid|mc_\w+)$/.test(k))) return false;
    if (/bot|crawl|spider|slurp|facebookexternalhit|google-inspectiontool|lighthouse/i.test(navigator.userAgent)) return false;
    let l = null;
    try { l = localStorage.getItem('hoebm-lang'); } catch (e) { /* tryb prywatny */ }
    if (l === 'pl' || l === 'en') return l === 'en';
    const p = (navigator.languages && navigator.languages[0]) || navigator.language || '';
    return !!p && !/^pl\b/i.test(p);
  } catch (e) { return false; }
}
// Link z tej samej domeny to świadome przejście (np. z Terms do wiążącego polskiego Regulaminu)
function zTejDomeny() { try { return new URL(document.referrer).host === location.host; } catch (e) { return false; } }
