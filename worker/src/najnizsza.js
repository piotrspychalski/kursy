// Kursy House of EBM — najniższa cena z 30 dni przed obniżką. (c) 2026 Piotr Spychalski · kod: MIT
// Podstawa: art. 4 ust. 2 ustawy o informowaniu o cenach; Wyjaśnienia Prezesa UOKiK (2023), pkt III.1, III.3, III.6, V i VI.7;
// Regulamin § 10 (kody rabatowe). Liczone przy każdym użyciu kodu, z dwóch historii:
//   1) ceny regularne: produkty.json → historiaCen {"kurs:ebm-101": [{od: ISO, cena: grosze}, …]} (pierwszy wpis = początek sprzedaży),
//   2) kody rabatowe ogłoszone klientom (publiczny: true), z ich poprzednimi warunkami (historia w KV r:<KOD>).
//      Kod indywidualny (publiczny: false) nie wyznacza ceny odniesienia; kod nieoznaczony (sprzed tej zmiany) też nie: panel prosi o oznaczenie.
// Okres: 30 dni kalendarzowych (czas polski) do dnia przed startem obniżki. Start obniżki = chwila, od której ten kod daje tę
// cenę bez przerwy, więc w trakcie promocji wynik się nie zmienia.

const STREFA = 'Europe/Warsaw';
const sek = iso => Math.floor(Date.parse(iso) / 1000);

// Północ czasu polskiego dnia, w którym jest chwila t, przesunięta o n dni kalendarzowych (s od epoki)
export function polnocPL(t, n = 0) {
  const cz = (chwila, opcje) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: STREFA, hourCycle: 'h23', ...opcje })
    .formatToParts(new Date(chwila * 1000)).map(x => [x.type, +x.value]));
  const d = cz(t, { year: 'numeric', month: 'numeric', day: 'numeric' });
  const utc = Date.UTC(d.year, d.month - 1, d.day + n) / 1000;
  return utc - cz(utc, { hour: 'numeric' }).hour * 3600; // zmiana czasu jest o 1:00 UTC, więc o północy UTC i polskiej przesunięcie jest to samo
}

// Ceny regularne jako odcinki [{od, do, cena}]
function regularne(historia) {
  const h = historia.map(x => ({ od: sek(x.od), cena: x.cena })).sort((a, b) => a.od - b.od);
  return h.map((x, i) => ({ ...x, do: h[i + 1] ? h[i + 1].od : Infinity }));
}

// Ceny produktu z kodem r w czasie: odcinki [{od, do, cena, publiczny}], także z poprzednich warunków kodu
export function cenyZKodem(r, idProduktu, reg, cenaPoRabacie, minimum) {
  const h = r.historia || [], odcinki = [];
  for (let i = 0; i <= h.length; i++) {
    const w = i < h.length ? h[i].przed : r;
    const od = i ? h[i - 1].kiedy : r.utworzono || 0;
    const koniec = Math.min(i < h.length ? h[i].kiedy : Infinity, w.do ? w.do + 1 : Infinity, w.wylaczono || Infinity, w.wyczerpano || Infinity);
    if (w.produkty && w.produkty.length && !w.produkty.includes(idProduktu)) continue;
    for (const c of reg) {
      const a = Math.max(od, c.od), b = Math.min(koniec, c.do), cena = cenaPoRabacie(w, c.cena);
      if (a >= b || cena >= c.cena || (cena > 0 && cena < minimum)) continue;
      const pop = odcinki[odcinki.length - 1], publiczny = (w.publiczny ?? r.publiczny) === true;
      if (pop && pop.do === a && pop.cena === cena && pop.publiczny === publiczny) pop.do = b;
      else odcinki.push({ od: a, do: b, cena, publiczny });
    }
  }
  return odcinki;
}

// r: użyty kod, kody: wszystkie kody (także wyłączone). → {cena, od: '30dni' | 'sprzedaz'} albo null (produkt bez historii cen)
export function najnizszaCena({ r, kody, idProduktu, historia, teraz, cenaPoRabacie, minimum }) {
  if (!historia || !historia.length) return null;
  const reg = regularne(historia), sprzedazOd = reg[0].od;
  const ceny = k => cenyZKodem(k, idProduktu, reg, cenaPoRabacie, minimum);
  // Start obniżki: początek nieprzerwanego okresu z tą samą ceną (sama zmiana oznaczenia, limitu czy terminu go nie przesuwa)
  const moje = ceny(r);
  let i = moje.findIndex(x => x.od <= teraz && teraz < x.do);
  let start = i < 0 ? teraz : moje[i].od;
  while (i > 0 && moje[i - 1].do === moje[i].od && moje[i - 1].cena === moje[i].cena) start = moje[--i].od;
  const dzien = polnocPL(start), poczatek = polnocPL(start, -30);
  // Sprzedaż ruszyła dopiero w dniu obniżki: okres kończy się z chwilą obniżki, bo wcześniejszego dnia nie ma
  const koniec = sprzedazOd >= dzien ? start : dzien;
  const wOkresie = x => x.od < koniec && x.do > poczatek;
  const brane = reg.filter(wOkresie).map(x => x.cena);
  if (!brane.length) brane.push((reg.filter(x => x.od <= start).pop() || reg[0]).cena);
  for (const k of kody) brane.push(...(k.kod === r.kod ? moje : ceny(k)).filter(x => x.publiczny && wOkresie(x)).map(x => x.cena));
  return { cena: Math.min(...brane), od: sprzedazOd > poczatek ? 'sprzedaz' : '30dni' };
}
