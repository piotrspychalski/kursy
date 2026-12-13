// Strona kursu: opis, czego się nauczysz, program z postępem
function wierszLekcji(k, l, done, biezaca) {
  const typ = l.type === 'video' && l.duration ? czas(l.duration) : TYP[l.type] || l.type;
  return `<li><a href="#/${k.slug}/${l.id}"${biezaca ? ' aria-current="page"' : ''}>
    <span class="znak${done ? ' ok' : ''}" aria-label="${done ? 'ukończona' : 'nieukończona'}"></span>
    <span class="t">${esc(l.title)}</span><span class="typ">${esc(typ)}</span></a></li>`;
}

function stronaKursu(k) {
  document.title = `${k.title} · House of EBM`;
  pasekGorny(k);
  const p = Postep.wczytaj(k.slug), done = new Set(p.done);
  const zrob = k.lekcje.filter(l => done.has(l.id)).length;
  const ostatnia = k.lekcje.find(l => l.id === p.last);
  const nastepna = ostatnia ? (done.has(ostatnia.id) ? k.lekcje[ostatnia.nr + 1] || ostatnia : ostatnia) : null;
  const start = zrob === k.lekcje.length
    ? `<p class="kicker">Kurs ukończony. Możesz wracać do dowolnej lekcji.</p><a class="btn jasny" href="#/${k.slug}/${k.lekcje[0].id}">Od początku</a>`
    : nastepna
      ? `<a class="btn" href="#/${k.slug}/${nastepna.id}">Kontynuuj: ${esc(nastepna.title)}</a>`
      : `<a class="btn" href="#/${k.slug}/${k.lekcje[0].id}">Zacznij kurs</a>`;
  const program = k.chapters.map((ch, ci) => `<section><h3><b>${ci + 1}</b>${esc(ch.title)}</h3>
    <ol>${ch.lessons.map(l => wierszLekcji(k, l, done.has(l.id))).join('')}</ol></section>`).join('');
  app.innerHTML = `<div class="strona">
    <p class="kicker"><a href="#/">Kursy</a></p>
    <h1>${esc(k.title)}</h1>
    <p class="lead">${esc(k.summary)}</p>
    <p class="meta">${k.chapters.length} rozdziałów · ${lekcjiSlownie(k.lekcje.length)}${k.wideoMin ? ` · ${czasSlownie(k.wideoMin)} wideo` : ''}${zrob ? ` · ukończone ${zrob}/${k.lekcje.length}` : ''}</p>
    ${start}
    ${k.outcomes && k.outcomes.length ? `<h2>Czego się nauczysz</h2><ul class="cele">${k.outcomes.map(o => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}
    <h2>Program</h2><div class="program">${program}</div></div>`;
  window.scrollTo(0, 0);
}
