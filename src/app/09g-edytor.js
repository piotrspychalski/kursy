// Poprawianie lekcji w przeglądarce i kursy robocze: tylko konto właściciela (sekret ADMINI; Worker: worker/src/edytor.js).
// „Popraw tekst” w lekcji otwiera zwykłą edycję na stronie. Zapis to propozycja: kurs się nie zmienia, kursanci widzą
// dotychczasowy tekst, a zmiany wprowadza do plików rozmowa kursu (skill poprawki-kursu).
// Gwiazdka przed tekstem („*skróć to”, do następnej gwiazdki albo końca akapitu) to wiadomość do Claude, nie treść lekcji.
// Kursy robocze (#/szkic-<kurs>) nie istnieją w publicznym katalogu; treść wydaje Worker dopiero po sprawdzeniu konta.
const EDYTOR = (() => {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function' || typeof KONTO === 'undefined') return {};
  const admin = () => { const s = KONTO.stan(); return !!(s && s.sesja && s.admin); };
  const szkic = slug => /^szkic-/.test(slug);
  const popr = Object.create(null); // slug → {lekcja: rekord} | null (nie wczytano: edycja zablokowana, żeby nie nadpisać)
  let edycja = null;                // {k, l, root, bloki, start} w trakcie edycji

  // ── bloki lekcji. Obrazki: w propozycji „img/<nazwa>” jak w course.json, na stronie adres publiczny albo podpisany
  const odkoduj = s => { try { return decodeURIComponent(s); } catch (e) { return s; } };
  const nazwaObrazka = u => { const m = /\/api\/plik\/[^/]+\/img\/([^?]+)/.exec(u); if (m) return odkoduj(m[1]); const p = /^img\/[^/]+\/(.+)$/.exec(u); return p ? p[1] : null; };
  const zNazwa = html => html.replace(/ src="([^"]+)"/g, (c, u) => { const n = nazwaObrazka(u.replace(/&amp;/g, '&')); return n ? ` src="img/${n}"` : c; });
  function zAdresem(html, l) {
    const mapa = {};
    for (const [, u] of (l.html || '').matchAll(/ src="([^"]+)"/g)) { const n = nazwaObrazka(u.replace(/&amp;/g, '&')); if (n) mapa[n] = u; }
    return html.replace(/ src="img\/([^"]+)"/g, (c, n) => mapa[n] ? ` src="${mapa[n]}"` : c);
  }
  const BLOK = /^(P|UL|OL|DL|H[1-6]|DIV|TABLE|PRE|HR|BLOCKQUOTE|FIGURE|SECTION|VIDEO|IFRAME)$/;
  // Tekst luzem (stare lekcje z importu) zbiera się w blok „data-luz”, który przy zapisie znika
  function rozbij(html) {
    const tpl = document.createElement('template'), out = [];
    tpl.innerHTML = html || '';
    let luz = null;
    for (const n of [...tpl.content.childNodes]) {
      if (n.nodeType === 1 && BLOK.test(n.tagName)) { luz = null; out.push(n); continue; }
      if (n.nodeType !== 1 && n.nodeType !== 3) continue;
      if (!luz) { if (n.nodeType === 3 && !n.textContent.trim()) continue; luz = document.createElement('div'); luz.dataset.luz = '1'; out.push(luz); }
      luz.appendChild(n);
    }
    return out;
  }
  function pudelko(wezly) {
    const box = document.createElement('template').content.appendChild(document.createElement('div')); // obojętny dokument: obrazki się nie ładują
    for (const n of wezly) box.appendChild(box.ownerDocument.importNode(n, true));
    for (const w of $$('[data-wyspa]', box)) { const v = document.createElement('template'); v.innerHTML = w.dataset.wyspa; w.replaceWith(v.content); }
    for (const e of $$('[data-b]', box)) e.removeAttribute('data-b');
    for (const e of $$('[data-luz]', box)) e.replaceWith(...e.childNodes);
    return box;
  }
  const zapis = wezly => zNazwa(pudelko(wezly).innerHTML).trim();
  // Zmieniony blok bez śladów edytora przeglądarki: <b>/<i>, style wpisane przy łączeniu akapitów, puste akapity, twarde spacje
  function czysty(wezly, przed) {
    const box = pudelko(wezly), nowy = (e, znacznik) => { const n = document.createElement(znacznik); n.append(...e.childNodes); e.replaceWith(n); return n; };
    $$('script,style,meta,link', box).forEach(e => e.remove());
    for (const e of $$('*', box)) for (const a of [...e.attributes]) if (/^on/i.test(a.name) || (a.name === 'style' && !przed.includes('style='))) e.removeAttribute(a.name);
    $$('b', box).forEach(e => nowy(e, 'strong'));
    $$('i', box).forEach(e => nowy(e, 'em'));
    $$('span,font', box).forEach(e => { if (!e.attributes.length || e.tagName === 'FONT') e.replaceWith(...e.childNodes); });
    $$('pre br', box).forEach(e => e.replaceWith('\n'));
    $$('pre div,pre p', box).forEach(e => e.replaceWith('\n', ...e.childNodes));
    $$('div', box).forEach(e => { if (!e.attributes.length && ![...e.children].some(x => BLOK.test(x.tagName))) nowy(e, 'p'); });
    $$('p,h1,h2,h3,h4,li,pre', box).forEach(e => { const o = e.lastChild; if (o && o.nodeName === 'BR' && e.tagName !== 'PRE') o.remove(); if (!e.textContent.trim() && !$('img,video,iframe,table', e)) e.remove(); });
    $$('ul,ol', box).forEach(e => { if (!e.children.length) e.remove(); });
    box.normalize();
    let h = zNazwa(box.innerHTML);
    if (!/\u00a0|&nbsp;/.test(przed)) h = h.replace(/(?:&nbsp;|\u00a0| )+/g, ' ');
    return h.trim();
  }
  // Propozycje na blokach tej wersji lekcji; „sieroty” to te, których akapit zmienił się już w kursie
  function dopasuj(zmiany, przed) {
    const na = {}, sieroty = [];
    for (const z of zmiany || []) {
      let i = z.nr === -1 && !z.przed ? -1 : przed[z.nr] === z.przed ? z.nr : -2;
      if (i === -2) { const te = przed.map((h, j) => h === z.przed ? j : -1).filter(j => j >= 0); if (te.length === 1) i = te[0]; }
      if (i === -2 || i in na) sieroty.push(z); else na[i] = z.po;
    }
    return { na, sieroty };
  }
  const rekord = (k, l) => (popr[k.slug] || {})[l.id] || null;
  function stanLekcji(k, l, r = rekord(k, l)) {
    const bloki = rozbij(l.html), przed = bloki.map(b => zapis([b]));
    return { bloki, przed, r, ...dopasuj(r && r.zmiany, przed) };
  }

  // ── wiadomości z gwiazdką (ta sama reguła w skrypcie skilla poprawki.cjs): gwiazdka na początku słowa, nie „surg*”
  const WIAD = /(^|[\s(„"])(\*+\s*[^*\s][^*]*(?:\*+|$))/g;
  const gwiazdek = html => (html.match(/\*/g) || []).length; // przypisy z gwiazdką są też w samych lekcjach: wiadomość to nowa gwiazdka
  const ileWiadomosci = html => { let n = 0; for (const e of rozbij(html)) for (const x of tekstowe(e)) n += [...x.data.matchAll(WIAD)].length; return n; };
  function tekstowe(e) { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), out = []; while (w.nextNode()) out.push(w.currentNode); return out; }
  function wyroznij(e) {
    for (const x of tekstowe(e)) {
      const cz = []; let od = 0;
      for (const m of x.data.matchAll(WIAD)) {
        const p = m.index + m[1].length, z = document.createElement('mark');
        z.className = 'ed-wiad'; z.title = 'Wiadomość do Claude, nie treść lekcji'; z.textContent = m[2];
        cz.push(x.data.slice(od, p), z); od = m.index + m[0].length;
      }
      if (cz.length) x.replaceWith(...cz, x.data.slice(od));
    }
  }

  // ── treść lekcji u właściciela: od razu z jego propozycjami, oznaczonymi z boku
  const trescBez = trescLekcji;
  trescLekcji = function (k, l) {
    if (!admin() || !rekord(k, l)) return trescBez(k, l);
    const { bloki, przed, na } = stanLekcji(k, l), box = document.createElement('template').content.appendChild(document.createElement('div'));
    const zmieniony = (po, i) => {
      if (!po) { const p = document.createElement('p'); p.className = 'ed-usun'; p.dataset.ed = 'usun'; p.textContent = `Usunięte: „${bloki[i].textContent.trim().slice(0, 90) || 'film albo obrazek'}”`; return [p]; }
      const w = rozbij(zAdresem(po, l)); const nowe = gwiazdek(po) > (i >= 0 ? gwiazdek(przed[i]) : 0); w.forEach(e => { e.dataset.ed = nowe ? 'wiad' : 'zmiana'; }); return w;
    };
    if (na[-1]) box.append(...zmieniony(na[-1], -1));
    bloki.forEach((b, i) => { if (i in na) box.append(...zmieniony(na[i], i)); else box.append(...(b.dataset.luz ? b.childNodes : [b])); });
    return box.innerHTML;
  };

  // ── kopia niezapisanej edycji w tej przeglądarce (zamknięta karta, „wstecz”, brak sieci)
  const kluczKopii = (k, l) => `hoebm-kursy:edytor:${k.slug}:${l.id}`;
  const kopia = {
    wez(k, l) { try { return JSON.parse(localStorage.getItem(kluczKopii(k, l))); } catch (e) { return null; } },
    zapisz(k, l, d) { try { localStorage.setItem(kluczKopii(k, l), JSON.stringify(d)); } catch (e) { /* pełny albo tryb prywatny */ } },
    usun(k, l) { try { localStorage.removeItem(kluczKopii(k, l)); } catch (e) { /* jw. */ } },
  };

  const odmiana = (n, a, b, c) => `${n} ${n === 1 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? b : c}`;
  function podsumuj(r) {
    const w = r.zmiany.reduce((n, z) => n + Math.max(0, ileWiadomosci(z.po) - ileWiadomosci(z.przed)), 0) + (r.wiadomosc ? 1 : 0), z = r.zmiany.length;
    return [z ? odmiana(z, 'zmieniony fragment', 'zmienione fragmenty', 'zmienionych fragmentów') : '', w ? odmiana(w, 'wiadomość do Claude', 'wiadomości do Claude', 'wiadomości do Claude') : ''].filter(Boolean).join(', ');
  }
  const czasPL = ms => new Date(ms).toLocaleString('pl-PL', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

  function pasek(k, l) {
    const h1 = $('.lekcja h1', app);
    if (!h1) return;
    const p = document.createElement('div'), r = rekord(k, l), kop = kopia.wez(k, l);
    p.className = 'ed-pasek'; p.lang = 'pl';
    if (!popr[k.slug]) {
      p.innerHTML = '<span class="ed-info zle">Nie udało się wczytać Twoich poprawek, więc edycja jest zablokowana.</span> <button type="button" class="link">Spróbuj ponownie</button>';
      $('button', p).addEventListener('click', async () => { await wczytajPopr(k.slug); odswiez(k, l); });
      return h1.after(p);
    }
    const sieroty = r ? stanLekcji(k, l).sieroty : [];
    p.innerHTML = `<button type="button" class="btn jasny" data-start>Popraw tekst</button>
      <span class="ed-info">${r ? `Czeka na wprowadzenie: ${esc(podsumuj(r))}. ${szkic(k.slug) ? '' : 'Kursanci widzą tekst bez zmian.'}` : szkic(k.slug) ? 'Wersja robocza, widzisz ją tylko Ty.' : ''}</span>
      ${r && r.wiadomosc ? `<p class="ed-calosc"><b>Do całej lekcji:</b> ${esc(r.wiadomosc)}</p>` : ''}
      ${sieroty.length ? `<details class="ed-sieroty"><summary>${odmiana(sieroty.length, 'poprawka dotyczy', 'poprawki dotyczą', 'poprawek dotyczy')} tekstu, który już się zmienił</summary>
        ${sieroty.map(z => `<p>${esc(rozbij(z.po).map(e => e.textContent).join(' ').slice(0, 300) || 'Usunięcie fragmentu')}</p>`).join('')}<button type="button" class="link" data-sieroty>Usuń je z listy</button></details>` : ''}
      ${kop ? `<p class="ed-kopia">Masz niezapisane poprawki z ${esc(czasPL(kop.czas))}. <button type="button" class="link" data-przywroc>Przywróć</button> <button type="button" class="link" data-odrzuc>Odrzuć</button></p>` : ''}`;
    h1.after(p);
    $('[data-start]', p).addEventListener('click', () => otworz(k, l));
    if (kop) {
      $('[data-przywroc]', p).addEventListener('click', () => otworz(k, l, kop));
      $('[data-odrzuc]', p).addEventListener('click', () => { kopia.usun(k, l); odswiez(k, l); });
    }
    if (sieroty.length) $('[data-sieroty]', p).addEventListener('click', async () => {
      const w = await wyslij(k, l, { zmiany: r.zmiany.filter(z => !sieroty.includes(z)), wiadomosc: r.wiadomosc });
      w === true ? odswiez(k, l) : alert(w);
    });
  }
  function odswiez(k, l) {
    const y = window.scrollY;
    if (sprzatnij) { sprzatnij(); sprzatnij = null; }
    lekcja(k, l);
    window.scrollTo(0, y);
  }

  // ── edycja
  const wyspa = v => { const d = document.createElement('div'); d.contentEditable = 'false'; d.className = 'ed-wyspa'; d.dataset.wyspa = v.outerHTML; d.textContent = `Film w lekcji ${v.dataset.media || ''}`.trim(); return d; };
  function otworz(k, l, kop) {
    let root = $('.lekcja .tresc', app);
    if (!root) { // lekcja z samym filmem albo quizem: tekst można dopisać
      root = document.createElement('div'); root.className = 'tresc';
      $('.lekcja .pliki, .lekcja .quiz, .lekcja .koniec', app).before(root);
    }
    const s = stanLekcji(k, l, kop || undefined), wstaw = (po, i) => {
      const w = rozbij(zAdresem(po, l));
      if (i >= 0 && w.length) {
        if (s.bloki[i].dataset.luz) { const d = document.createElement('div'); d.dataset.luz = '1'; d.append(...w.flatMap(e => e.dataset.luz ? [...e.childNodes] : [e])); w.splice(0, w.length, d); }
        w[0].dataset.b = i;
      }
      return w;
    };
    root.textContent = '';
    if (s.na[-1]) root.append(...wstaw(s.na[-1], -1));
    s.bloki.forEach((b, i) => { if (i in s.na) root.append(...wstaw(s.na[i], i)); else { const c = b.cloneNode(true); c.dataset.b = i; root.append(c); } });
    if (!root.firstChild) root.innerHTML = '<p><br></p>';
    $$('video,iframe', root).forEach(v => { const w = wyspa(v), b = v.dataset.b; if (b != null) { v.removeAttribute('data-b'); w.dataset.wyspa = v.outerHTML; w.dataset.b = b; } v.replaceWith(w); });
    root.contentEditable = 'true'; root.classList.add('ed-otwarty'); root.spellcheck = true;
    root.setAttribute('role', 'textbox'); root.setAttribute('aria-multiline', 'true'); root.setAttribute('aria-label', 'Tekst lekcji');
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); document.execCommand('styleWithCSS', false, false); } catch (e) { /* starsza przeglądarka */ }

    const g = $('.ed-pasek', app), dol = document.createElement('div');
    g.className = 'ed-pasek ed-narz'; g.setAttribute('role', 'toolbar'); g.setAttribute('aria-label', 'Edycja lekcji');
    g.innerHTML = `<button type="button" data-k="bold" title="Pogrubienie"><b>B</b></button><button type="button" data-k="italic" title="Kursywa (opinie)"><i>I</i></button>
      <button type="button" data-k="H3">Nagłówek</button><button type="button" data-k="P">Akapit</button><button type="button" data-k="insertUnorderedList">Lista</button><button type="button" data-k="link">Link</button><button type="button" data-k="PRE" title="Tekst do skopiowania z przyciskiem Kopiuj">Ramka</button>
      <button type="button" class="btn" data-zapisz>Zapisz</button><button type="button" class="link" data-anuluj>Anuluj</button><span class="ed-info" role="status"></span>`;
    dol.className = 'ed-dol'; dol.lang = 'pl';
    dol.innerHTML = `<p class="wsk">Tekst po gwiazdce to wiadomość do Claude, np. <b>*skróć ten akapit</b>. Kończy ją druga gwiazdka albo koniec akapitu.</p>
      <label for="edWiad">Wiadomość do Claude o całej lekcji (film, quiz, tytuł, obrazki)</label><textarea id="edWiad" rows="3" maxlength="6000"></textarea>
      <button type="button" class="link" data-oryginal>Cofnij wszystkie moje poprawki w tej lekcji</button>`;
    root.after(dol);
    const pole = $('#edWiad', dol);
    pole.value = (s.r && s.r.wiadomosc) || '';
    const e = edycja = { k, l, root, pole, s, info: $('.ed-info', g), wejscie: null, zmienione: !!kop, zegar: null };
    e.wejscie = JSON.stringify(zbierz(e));
    const ruch = () => {
      e.zmienione = true; e.info.textContent = 'Niezapisane'; e.info.classList.remove('zle');
      clearTimeout(e.zegar);
      e.zegar = setTimeout(() => { if (edycja === e) kopia.zapisz(k, l, { ...zbierz(e), czas: Date.now() }); }, 700);
    };
    if (kop) e.info.textContent = 'Niezapisane';
    root.addEventListener('input', ruch); pole.addEventListener('input', ruch);
    // Wklejanie i przeciąganie: sam tekst, bez formatowania z Worda czy stron
    root.addEventListener('paste', ev => { ev.preventDefault(); document.execCommand('insertText', false, ev.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')); });
    root.addEventListener('drop', ev => ev.preventDefault());
    for (const x of [root, pole]) x.addEventListener('keydown', ev => { if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); zapiszEdycje(); } });
    g.addEventListener('mousedown', ev => { if (ev.target.closest('[data-k]')) ev.preventDefault(); }); // zaznaczenie zostaje w tekście
    g.addEventListener('click', ev => { const b = ev.target.closest('[data-k]'); if (b) { formatuj(root, b.dataset.k); ruch(); } });
    $('[data-zapisz]', g).addEventListener('click', () => zapiszEdycje());
    $('[data-anuluj]', g).addEventListener('click', () => {
      if (JSON.stringify(zbierz(e)) !== e.wejscie && !confirm('Odrzucić zmiany od ostatniego zapisu?')) return;
      clearTimeout(e.zegar); kopia.usun(k, l); edycja = null; odswiez(k, l);
    });
    $('[data-oryginal]', dol).addEventListener('click', async () => {
      if (!confirm('Usunąć wszystkie Twoje poprawki i wiadomości w tej lekcji?')) return;
      const w = await wyslij(k, l, { zmiany: [], wiadomosc: '' });
      if (w !== true) { e.info.textContent = w; e.info.classList.add('zle'); return; }
      clearTimeout(e.zegar); kopia.usun(k, l); edycja = null; odswiez(k, l);
    });
    root.focus({ preventScroll: true });
  }
  const blokKursora = root => { const z = getSelection(); let n = z.rangeCount ? z.getRangeAt(0).startContainer : null; if (!n || !root.contains(n) || n === root) return null; while (n.parentNode !== root) n = n.parentNode; return n.nodeType === 1 ? n : null; };
  function formatuj(root, co) {
    if (!root.contains(getSelection().anchorNode)) root.focus();
    const przed = blokKursora(root), nr = przed && przed.dataset.b;
    if (co === 'link') { const u = prompt('Adres linku (https://…), pusty usuwa link:', 'https://'); if (u === null) return; /^https?:\/\/\S+\.\S+/.test(u.trim()) ? document.execCommand('createLink', false, u.trim()) : document.execCommand('unlink'); }
    else if (/^(H3|P|PRE)$/.test(co)) document.execCommand('formatBlock', false, co); else document.execCommand(co);
    const po = blokKursora(root);
    if (co === 'PRE' && po && po.tagName === 'PRE') po.className = 'kopiuj';
    if (co !== 'PRE' && po && po.tagName !== 'PRE' && po.className === 'kopiuj') po.removeAttribute('class');
    // Zmiana rodzaju bloku tworzy nowy element: zachowaj powiązanie z pierwotnym akapitem
    if (nr != null && po && po.dataset.b == null && !$(`[data-b="${nr}"]`, root)) po.dataset.b = nr;
  }
  // Tekst z edytora → lista propozycji względem lekcji z kursu
  function zbierz({ root, pole, s }) {
    const grupy = { '-1': [] };
    let ost = -1;
    for (const n of root.childNodes) {
      const b = n.nodeType === 1 && n.dataset.b != null ? +n.dataset.b : -1;
      if (b > ost) { ost = b; grupy[b] = []; }
      if (n.nodeType === 1 || (n.nodeType === 3 && n.data.trim())) grupy[ost].push(n);
    }
    const zmiany = [], dodaj = (nr, przed) => {
      const w = grupy[nr] || [];
      if (nr >= 0 && zapis(w) === przed) return;
      const po = czysty(w, przed);
      if (po !== przed) zmiany.push({ nr, przed, po });
    };
    dodaj(-1, '');
    s.przed.forEach((h, i) => dodaj(i, h));
    return { zmiany: [...zmiany, ...s.sieroty], wiadomosc: pole.value.trim() };
  }
  async function wyslij(k, l, d, nadpisz) {
    const byl = rekord(k, l);
    const { status, d: w } = await KONTO.api('POST', `/api/admin/poprawki/${k.slug}/${l.id}`, { ...d, kiedy: byl ? byl.kiedy : null, nadpisz });
    if (status === 200) { if (w.rekord) popr[k.slug][l.id] = w.rekord; else delete popr[k.slug][l.id]; return true; }
    if (status === 409) return confirm('Tę lekcję zapisano też w innej karcie albo na innym urządzeniu. Zastąpić tamten zapis tym?') ? wyslij(k, l, d, true) : 'Nie zapisano. Tekst został w edytorze.';
    return status === 401 ? 'Sesja wygasła. Zaloguj się w drugiej karcie i zapisz ponownie.' : status === 413 ? 'Za dużo zmian naraz.' : 'Nie udało się zapisać. Tekst został w edytorze, spróbuj ponownie.';
  }
  async function zapiszEdycje() {
    const e = edycja;
    if (!e || e.trwa) return false;
    e.trwa = true; e.info.classList.remove('zle'); e.info.textContent = 'Zapisuję…';
    const dane = zbierz(e), w = await wyslij(e.k, e.l, dane);
    e.trwa = false;
    if (w !== true) { e.info.textContent = w; e.info.classList.add('zle'); return false; }
    if (edycja !== e) return true;
    // W trakcie wysyłania dopisano coś jeszcze: edytor zostaje otwarty
    if (JSON.stringify(zbierz(e)) !== JSON.stringify(dane)) { e.info.textContent = 'Zapisano, nowsze zmiany są niezapisane'; return true; }
    clearTimeout(e.zegar); kopia.usun(e.k, e.l); edycja = null; odswiez(e.k, e.l);
    return true;
  }
  // Wyjście z lekcji linkiem najpierw zapisuje; „wstecz” i zamknięcie karty zostawiają kopię do przywrócenia
  document.addEventListener('click', async ev => {
    const a = ev.target.closest && ev.target.closest('a[href]');
    if (!a || !edycja || !edycja.zmienione || a.target === '_blank' || ev.metaKey || ev.ctrlKey) return;
    ev.preventDefault(); ev.stopPropagation();
    if (!edycja.root.contains(a) && await zapiszEdycje()) location.href = a.href;
  }, true);
  window.addEventListener('beforeunload', ev => { if (edycja && edycja.zmienione) { kopia.zapisz(edycja.k, edycja.l, { ...zbierz(edycja), czas: Date.now() }); ev.preventDefault(); } });

  // ── wpięcie w odtwarzacz
  async function wczytajPopr(slug) {
    const { status, d } = await KONTO.api('GET', `/api/admin/poprawki/${slug}`);
    popr[slug] = status === 200 ? d.lekcje : null;
  }
  const wezBez = KURSY.wez;
  KURSY.wez = async slug => {
    if (!admin()) return wezBez(slug);
    let k;
    if (szkic(slug)) {
      k = KURSY.dane[slug];
      if (!k || k._tresc < Date.now() / 1000 + 600) {
        const { status, d } = await KONTO.api('GET', `/api/admin/szkic/${slug.slice(6)}`);
        if (status !== 200) throw new Error('brak kursu');
        KURSY.dodaj({ ...d, _tresc: d.wygasa }); k = KURSY.dane[slug];
      }
    } else k = await wezBez(slug);
    if (!popr[slug]) await wczytajPopr(slug);
    return k;
  };
  const lekcjaBez = lekcja;
  lekcja = function (k, l) {
    if (edycja) { clearTimeout(edycja.zegar); if (edycja.zmienione) kopia.zapisz(edycja.k, edycja.l, { ...zbierz(edycja), czas: Date.now() }); edycja = null; }
    lekcjaBez(k, l);
    if (!admin() || zamknieta(k, l)) return;
    $$('.tresc [data-ed="wiad"]', app).forEach(wyroznij);
    pasek(k, l);
  };
  let szkice = null;
  const listaBez = listaKatalogu;
  listaKatalogu = function () {
    listaBez();
    if (!admin()) return;
    const tu = location.hash;
    (szkice = szkice || KONTO.api('GET', '/api/admin/szkice').then(({ status, d }) => { if (status !== 200) szkice = null; return status === 200 ? d.szkice : []; })).then(lista => {
      const cel = $('#katalogLista', app);
      if (!lista.length || location.hash !== tu || !cel || $('#edSzkice', app)) return;
      cel.insertAdjacentHTML('beforebegin', `<section id="edSzkice"><h2 class="grupa">Wersje robocze (widzisz tylko Ty)</h2><ul class="katalog">${lista.map(s => `<li><a href="#/${esc(s.slug)}"><h3>${esc(s.title)}</h3><span class="meta">${lekcjiSlownie(s.lessons || 0)}${s.kiedy ? ` · wgrana ${esc(czasPL(s.kiedy))}` : ''}</span></a></li>`).join('')}</ul></section>`);
    });
  };

  const css = document.createElement('style');
  css.textContent = `.ed-pasek{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin:0 0 20px;font:400 14px/1.45 var(--sans)}.ed-pasek .btn{padding:6px 14px;font-size:14px}.ed-pasek p,.ed-pasek details{flex-basis:100%;margin:0}
  .ed-info{color:var(--muted)}.ed-info.zle{color:var(--blood);font-weight:600}.ed-calosc,.ed-kopia,.ed-sieroty{padding:8px 12px;background:var(--sheet);border-left:3px solid #C9A227}
  .ed-narz{position:sticky;top:var(--top);z-index:15;gap:6px;padding:8px 0;background:var(--paper);border-bottom:2px solid var(--ink)}.ed-narz [data-k]{min-width:34px;min-height:34px;padding:4px 10px;border:1px solid var(--hair);background:#fff;color:var(--ink)}
  .ed-narz [data-zapisz]{margin-left:auto}.ed-otwarty{outline:2px solid var(--ink);outline-offset:10px;background:#fff;min-height:80px}
  .ed-wyspa{padding:14px;margin:12px 0;border:1px dashed var(--muted);color:var(--muted);text-align:center;font-size:14px;user-select:none}
  .tresc [data-ed]{box-shadow:-12px 0 0 var(--paper),-15px 0 0 #C9A227}.tresc .ed-usun{color:var(--muted);text-decoration:line-through;font-size:14px}mark.ed-wiad{background:#F6E7A8;color:inherit;padding:1px 3px}
  .ed-dol{margin:26px 0;padding:14px 18px;border:1px solid var(--hair);background:var(--sheet);font-size:14px}.ed-dol .wsk{margin:0 0 12px}.ed-dol label{display:block;font-weight:600;margin-bottom:4px}
  .ed-dol textarea{width:100%;font:400 16px/1.4 var(--sans);padding:8px 10px;border:1px solid var(--hair);background:#fff;color:var(--ink-2);margin-bottom:10px}`;
  document.head.appendChild(css);
  return { rozbij, zapis, czysty, dopasuj, ileWiadomosci };
})();
