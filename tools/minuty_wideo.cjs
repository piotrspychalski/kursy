// Minuty wideo w kursie: filmy lekcji (duration w course.json) i filmy wplecione w tekst (<id lekcji>-wN; długość „s” w wideo.json).
// Wspólne dla build.js (lista kursów, strona kursu) i worker/tools/tresc.cjs (certyfikat).
module.exports = (kurs, wideo) => {
  const lekcje = kurs.chapters.flatMap(r => r.lessons);
  const wplecione = Object.entries(wideo).filter(([id, v]) => /-w\d+$/.test(id) && v.s && lekcje.some(l => id.startsWith(l.id + '-w')));
  return Math.round((lekcje.reduce((s, l) => s + (l.duration || 0), 0) + wplecione.reduce((s, [, v]) => s + v.s, 0)) / 60);
};
