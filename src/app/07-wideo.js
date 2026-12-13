// Wideo: Bunny Stream (gdy jest id filmu i biblioteka w content/site.json), plik lokalny (podgląd na tym komputerze)
// albo zaślepka „w przygotowaniu”
function zrodloWideo(k, id) {
  const m = (k.media || {})[id];
  if (m && m.bunny && KATALOG.bunnyLibrary) return { bunny: `https://iframe.mediadelivery.net/embed/${encodeURIComponent(KATALOG.bunnyLibrary)}/${encodeURIComponent(m.bunny)}?autoplay=false&preload=true&responsive=true` };
  if (m && m.file) return { file: m.file };
  return null;
}

function odtwarzaczWideo(k, id) {
  const z = zrodloWideo(k, id);
  if (z && z.bunny) return `<iframe src="${esc(z.bunny)}" loading="lazy" title="Wideo lekcji" allow="accelerometer; gyroscope; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
  if (z && z.file) return `<video controls preload="metadata" playsinline src="${esc(z.file)}"></video>`;
  return `<div class="brak"><div><b>Wideo w przygotowaniu</b>Film do tej lekcji przenosimy na nowy serwer.</div></div>`;
}

// Krótkie filmy wplecione w tekst lekcji (<video class="wplecione" data-media="…">)
function wplecioneWideo(k, el) {
  $$('video.wplecione[data-media]', el).forEach(v => {
    const z = zrodloWideo(k, v.dataset.media);
    if (z && z.file) { v.src = z.file; v.controls = true; v.preload = 'metadata'; v.playsInline = true; }
    else if (z && z.bunny) { const f = document.createElement('div'); f.className = 'wideo'; f.innerHTML = odtwarzaczWideo(k, v.dataset.media); v.replaceWith(f); }
    else v.remove();
  });
}
