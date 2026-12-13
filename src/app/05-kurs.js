// Strona kursu: opis, czego się nauczysz, program z postępem
function wierszLekcji(k, l, done, biezaca) {
  const typ = l.type === 'video' && l.duration ? czas(l.duration) : TYP[l.type] || l.type;
  const zamk = zamknieta(k, l), gdzie = dostepKursu(k.slug) === 'logowanie' ? 'po zalogowaniu' : 'w pełnej wersji';
  return `<li><a href="#/${k.slug}/${l.id}" data-id="${esc(l.id)}"${biezaca ? ' aria-current="page"' : ''}${zamk ? ` class="zamk" title="Lekcja ${gdzie}"` : ''}>
    <span class="znak${done ? ' ok' : ''}" aria-hidden="true"></span>
    <span class="t">${esc(l.title)}<span class="sr">${done ? ' (ukończona)' : ''}${zamk ? ` (${gdzie})` : ''}</span></span><span class="typ">${zamk ? '<i class="klodka" aria-hidden="true"></i>' : ''}${esc(typ)}</span></a></li>`;
}

// Rozdział z licznikiem ukończonych lekcji (spis w odtwarzaczu i program na stronie kursu)
function rozdzial(k, ch, ci, done, biezaca) {
  const zrob = ch.lessons.filter(l => done.has(l.id)).length;
  return `<section><h3><b>${ci + 1}</b><span>${esc(ch.title)}</span><span class="ile" data-rozdz="${ci}" title="Ukończone lekcje w rozdziale">${zrob}/${ch.lessons.length}</span></h3>
    <ol>${ch.lessons.map(l => wierszLekcji(k, l, done.has(l.id), l === biezaca)).join('')}</ol></section>`;
}

function stronaKursu(k) {
  document.title = `${k.title} · House of EBM`;
  pasekGorny(k);
  const p = Postep.wczytaj(k.slug), done = new Set(p.done);
  const zrob = k.lekcje.filter(l => done.has(l.id)).length;
  const nastepna = kolejna(k, p);
  const start = !nastepna
    ? `<p class="kicker">Kurs ukończony. Możesz wracać do dowolnej lekcji.</p><a class="btn jasny" href="#/${k.slug}/${k.lekcje[0].id}">Od początku</a>`
    : zrob || p.last
      ? `<a class="btn" href="#/${k.slug}/${nastepna.id}">Kontynuuj<small>${esc(nastepna.title)}</small></a>`
      : `<a class="btn" href="#/${k.slug}/${k.lekcje[0].id}">Zacznij kurs</a>`;
  const program = k.chapters.map((ch, ci) => rozdzial(k, ch, ci, done)).join('');
  app.innerHTML = `<div class="strona">
    <p class="kicker"><a href="#/">Kursy</a></p>
    <h1>${esc(k.title)}</h1>
    <p class="lead">${esc(k.summary)}</p>
    <p class="meta">${rozdzialowSlownie(k.chapters.length)} · ${lekcjiSlownie(k.lekcje.length)}${k.wideoMin ? ` · ${czasSlownie(k.wideoMin)} wideo` : ''} · ${esc(etykietaDostepu(k.slug))}${zrob ? ` · ukończone ${zrob}/${k.lekcje.length}` : ''}</p>
    <div class="start">${start}</div>
    ${k.outcomes && k.outcomes.length ? `<h2>Czego się nauczysz</h2><ul class="cele">${k.outcomes.map(o => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}
    <h2>Program</h2><div class="program">${program}</div>
    ${zrob || p.last ? `<p class="reset"><button type="button" class="link" id="reset">Wyczyść postęp w tym kursie</button> <span>(zapisany tylko w tej przeglądarce)</span></p>` : ''}</div>`;
  const r = $('#reset', app);
  if (r) r.addEventListener('click', () => {
    if (!confirm(`Wyczyścić postęp w kursie „${k.title}”? Ukończone lekcje, wyniki quizów i miejsca w filmach zostaną usunięte z tej przeglądarki.`)) return;
    Postep.wyczysc(k.slug);
    stronaKursu(k);
  });
}
