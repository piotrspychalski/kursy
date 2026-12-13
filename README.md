# Kursy House of EBM

Strona kursów House of EBM (EBM, metodologia badań, praca naukowa) przeniesionych z Thinkific. Statyczna strona w konwencji Sports Academy: `node build.js` bez zależności, publikacja przez GitHub Pages, wideo z Bunny Stream.

Pilot: **EBM 001 – Wprowadzenie** (PL). Ma 8 rozdziałów i 29 lekcji: 12 wideo, 16 tekstowych i quiz z 6 pytaniami.

## Jak to działa

| Co | Gdzie |
|---|---|
| Program, teksty lekcji, quizy | `content/<kurs>/course.json` (generowane z eksportu Thinkific) |
| Obrazki lekcji | `content/<kurs>/img/` |
| Wideo | Bunny Stream: id filmów w `content/<kurs>/wideo.json`, biblioteka w `content/site.json` (841137 „Kursy House of EBM”, Frankfurt) |
| Odtwarzacz | `src/shell.html` (układ, style) + `src/app/*.js` (logika) |
| Postęp kursanta | localStorage przeglądarki, bez kont |

Adresy (houseofebm.com):

| Adres | Co | Źródło |
|---|---|---|
| `/` | strona domowa House of EBM | `src/strony/dom.html` |
| `/kursy/` | kursy po polsku: `#/` katalog, `#/ebm-001` strona kursu, `#/ebm-001/02-03` lekcja | `src/shell.html` + `src/app/` |
| `/courses/` | kursy po angielsku (na razie zapowiedź) | `src/strony/courses.html` |
| inne | 404 + przekierowania starych adresów Thinkific (`/courses/<kurs>`, `/courses/take/<kurs>/…`) | `src/strony/404.html` |

Na telefonie spis treści w lekcji otwiera się jako arkusz od dołu.

## Polecenia

```bash
python3 -I tools/import_thinkific.py "<OneDrive>/40 House of EBM/Thinkific export 2026-12-13" ebm-001
node build.js
node tests/test.js
python3 -I tools/bunny_upload.py ebm-001 --czekaj   # filmy z OneDrive do Bunny Stream
node tools/serve.js 8748   # podgląd: / strona domowa, /kursy/ kursy PL
```

- **Import:** czyści HTML z edytora Froala, kopiuje obrazki, przenosi quizy i pomija ankiety oraz link do Zooma. Ręczne poprawki (tytuł, opis, poprawione mapowanie filmów) są w `tools/poprawki.json`.
- **Build:** lokalnie kopiuje oryginały wideo z OneDrive do `media/pliki/` (w `.gitignore`), żeby podgląd je odtwarzał. Pomija pliki powyżej 200 MB, czyli nagrania live (`MEDIA_MAX_MB=600 node build.js`, żeby je dołączyć). W CI wideo jest wyłącznie z Bunny Stream.
- **Podgląd:** serwer obsługuje Range, więc filmy można przewijać.
- **Bunny Stream:** `tools/bunny_upload.py` wgrywa filmy z `media/zrodla-<kurs>.json` (kopia z `media/pliki/`, inaczej oryginał z OneDrive) do biblioteki z `content/site.json` i zapisuje id w `content/<kurs>/wideo.json`. Tytuł w Bunny: „EBM 001 · 01-02 · Intro”, kolekcja na kurs. Klucz API biblioteki czyta z pęku kluczy macOS (`security add-generic-password -s bunny-stream -a kursy -w`) albo ze zmiennej `BUNNY_STREAM_KEY`. Ponowne uruchomienie pomija wgrane filmy. Dozwolone domeny w Bunny: houseofebm.com, www.houseofebm.com, piotrspychalski.pl, localhost; podpisane linki są wyłączone do czasu Stripe.

## Dalej

1. **Bunny Stream:** EBM 001 wgrany (13 filmów). Kolejne kursy: import, potem `tools/bunny_upload.py <kurs>`.
2. **Domena:** houseofebm.com (DNS w OVH: A/AAAA na GitHub Pages, www jako CNAME).
3. **Kolejne kursy:** 101, 201, 302 i 001 EN (import tym samym skryptem; brakujące filmy według `mapa-wideo.md` w eksporcie).
4. **Stripe (później):** Checkout → webhook → Cloudflare Worker (uprawnienia), logowanie linkiem z e-maila, podpisane linki Bunny. Lekcje z podglądem zostają otwarte.

## Licencje

Kod: MIT (`LICENSE`). Treść kursów: wszelkie prawa zastrzeżone (`LICENSE-CONTENT`). Nazwa i logo House of EBM: `LICENSE-LOGO`.
