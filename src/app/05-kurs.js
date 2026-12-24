// Strona kursu: opis, czego się nauczysz, program z postępem
function wierszLekcji(k, l, done, biezaca) {
  const typ = l.type === 'video' && l.duration ? czas(l.duration) : typLekcji(l.type);
  const zamk = zamknieta(k, l), gdzie = dostepKursu(k.slug) === 'logowanie' ? t('po zalogowaniu', 'after signing in') : t('w pełnej wersji', 'in the full course');
  return `<li><a href="#/${k.slug}/${l.id}" data-id="${esc(l.id)}"${biezaca ? ' aria-current="page"' : ''}${zamk ? ` class="zamk" title="${t('Lekcja', 'Lesson')} ${gdzie}"` : ''}>
    <span class="znak${done ? ' ok' : ''}" aria-hidden="true"></span>
    <span class="t">${esc(l.title)}<span class="sr">${done ? t(' (ukończona)', ' (completed)') : ''}</span>${zamk ? `<span class="sr"> (${gdzie})</span>` : ''}</span><span class="typ">${zamk ? '<i class="klodka" aria-hidden="true"></i>' : ''}${esc(typ)}</span></a></li>`;
}

// Rozdział z licznikiem ukończonych lekcji (spis w odtwarzaczu i program na stronie kursu)
function rozdzial(k, ch, ci, done, biezaca) {
  const zrob = ch.lessons.filter(l => done.has(l.id)).length;
  return `<section><h3><b>${ci + 1}</b><span>${esc(ch.title)}</span><span class="ile" data-rozdz="${ci}" title="${t('Ukończone lekcje w rozdziale', 'Completed lessons in this chapter')}">${zrob}/${ch.lessons.length}</span></h3>
    <ol>${ch.lessons.map(l => wierszLekcji(k, l, done.has(l.id), l === biezaca)).join('')}</ol></section>`;
}

function stronaKursu(k) {
  document.title = `${k.title} · House of EBM`;
  pasekGorny(k);
  const p = Postep.wczytaj(k.slug), done = new Set(p.done);
  const zrob = k.lekcje.filter(l => done.has(l.id)).length;
  const nastepna = kolejna(k, p);
  const start = !nastepna
    ? `<p class="kicker">${t('Kurs ukończony. Możesz wracać do dowolnej lekcji.', 'Course completed. You can go back to any lesson.')}</p><a class="btn jasny" href="#/${k.slug}/${k.lekcje[0].id}">${t('Od początku', 'Start again')}</a>`
    : zrob || p.last
      ? `<a class="btn" href="#/${k.slug}/${nastepna.id}">${t('Kontynuuj', 'Continue')}<small>${esc(nastepna.title)}</small></a>`
      : `<a class="btn" href="#/${k.slug}/${k.lekcje[0].id}">${t('Zacznij kurs', 'Start the course')}</a>`;
  const program = k.chapters.map((ch, ci) => rozdzial(k, ch, ci, done)).join('');
  app.innerHTML = `<div class="strona">
    <p class="kicker"><a href="${listaKursow()}">${t('Kursy', 'Courses')}</a></p>
    <h1>${esc(k.title)}</h1>
    <p class="lead">${esc(k.summary)}</p>
    <p class="meta">${rozdzialowSlownie(k.chapters.length)} · ${lekcjiSlownie(k.lekcje.length)}${k.wideoMin ? ` · ${czasSlownie(k.wideoMin)} ${t('wideo', 'of video')}` : ''} · ${esc(etykietaDostepu(k.slug))}${zrob ? ` · ${t('ukończone', 'completed')} ${zrob}/${k.lekcje.length}` : ''}</p>
    <div class="start">${start}</div>
    ${k.outcomes && k.outcomes.length ? `<h2>${t('Czego się nauczysz', 'What you will learn')}</h2><ul class="cele">${k.outcomes.map(o => `<li>${esc(o)}</li>`).join('')}</ul>` : ''}
    <h2>${t('Program', 'Syllabus')}</h2><div class="program">${program}</div></div>`;
}
