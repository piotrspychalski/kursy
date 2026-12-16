// Dane kursów: katalog jest w stronie (KATALOG), pełny kurs ładuje się z k/<slug>.js przy pierwszym wejściu
const KURSY = {
  dane: Object.create(null), czeka: Object.create(null), // bez prototypu: adres #/constructor to nie kurs
  dodaj(k) {
    k.lekcje = [];
    k.chapters.forEach((ch, ci) => ch.lessons.forEach((l, li) => { l.ci = ci; l.li = li; l.nr = k.lekcje.length; k.lekcje.push(l); }));
    k.wideoMin = Math.round(k.lekcje.reduce((s, l) => s + (l.duration || 0), 0) / 60);
    this.dane[k.slug] = k;
    (this.czeka[k.slug] || []).forEach(c => c.ok(k));
    delete this.czeka[k.slug];
  },
  wez(slug) {
    return new Promise((ok, nie) => {
      if (this.dane[slug]) return ok(this.dane[slug]);
      if (!KATALOG.kursy.some(k => k.slug === slug)) return nie(new Error('brak kursu'));
      (this.czeka[slug] = this.czeka[slug] || []).push({ ok, nie });
      if (!document.getElementById('k-' + slug)) {
        const s = document.createElement('script');
        s.id = 'k-' + slug; s.src = `k/${slug}.js`;
        // Błąd sieci: odrzuć wszystkich czekających i usuń znacznik, żeby następne wejście spróbowało od nowa
        s.onerror = () => {
          s.remove();
          const czekali = this.czeka[slug] || [];
          delete this.czeka[slug];
          czekali.forEach(c => c.nie(new Error('nie udało się wczytać kursu')));
        };
        document.head.appendChild(s);
      }
    });
  },
};
