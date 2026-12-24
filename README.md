# Kursy House of EBM

Strona houseofebm.com: kursy EBM, metodologii badań i pracy naukowej. Statyczna, budowana przez `node build.js` bez zależności i publikowana przez GitHub Pages. Filmy są w Bunny Stream, a logowanie, płatności, postęp na koncie i certyfikaty obsługuje Cloudflare Worker ([worker/README.md](worker/README.md)).

## Gdzie co jest

| Co | Gdzie |
|---|---|
| Kursy otwarte (EBM 001 PL i EN, AI 001) | `content/<kurs>/` |
| Kursy zamknięte (płatne albo po zalogowaniu) | prywatne repo `kursy-tresc`, lokalnie obok tego katalogu albo pod `TRESC=…` |
| Program, teksty lekcji, quizy | `course.json` kursu |
| Identyfikatory filmów w Bunny | `wideo.json` kursu; biblioteka w `content/site.json` |
| Ceny i lista kursów zamkniętych | `worker/produkty.json` |
| Odtwarzacz i katalog | `src/shell.html` (układ, style) i `src/app/*.js` (logika) |
| Postęp kursanta | `localStorage` przeglądarki, a po zalogowaniu także Worker |

Na publiczną stronę trafia z kursu zamkniętego tylko program i lekcje podglądu.

## Adresy

| Adres | Źródło |
|---|---|
| `/` | `src/strony/dom.html` |
| `/kursy/` (`#/` katalog, `#/ebm-001` kurs, `#/ebm-001/02-03` lekcja) | `src/shell.html` i `src/app/` |
| `/courses/` | ten sam katalog co `/kursy/`, po angielsku (`src/shell.html`, metadane w `src/courses-meta.html`) |
| `/<nazwa>/`, np. `/regulamin/`, `/terms/`, `/admin/`, `/certyfikat/` | `src/strony/<nazwa>.html` |
| brak strony i stare adresy z Thinkific | `src/strony/404.html` |
| `/sports-academy/`, `/surgitome/` | osobne repozytoria, dokłada je `.github/workflows/pages.yml` |

## Polecenia

```bash
npm test                     # wszystkie testy: strona, odtwarzacz, Worker
node build.js                # budowa do dist/
node tools/serve.js 8748     # podgląd dist/ pod http://localhost:8748/

python3 -I tools/import_thinkific.py "<folder eksportu Thinkific>" ebm-001           # kurs otwarty
python3 -I tools/import_thinkific.py "<folder eksportu Thinkific>" ebm-101 --tresc   # kurs zamknięty
python3 -I tools/bunny_upload.py ebm-001 --proba     # plan wgrania filmów; bez --proba wgrywa do Bunny
```

- **Import** nadpisuje `course.json`, `img/` i `pliki/` kursu. Każdą ręczną zmianę zapisuj w poprawkach: `tools/poprawki/<kurs>.json` (kurs otwarty) albo `kursy-tresc/poprawki/<kurs>.json` (zamknięty), a poprawione obrazki w `<kurs>/obrazki/` obok tego pliku. Format opisuje początek skryptu.
- **Budowa** kopiuje lokalnie oryginały filmów z OneDrive do `media/pliki/`, bez plików powyżej 200 MB (limit zmienia `MEDIA_MAX_MB`).
- **Klucz API Bunny** jest w pęku kluczy macOS, nigdy w repozytorium. Opis na początku `tools/bunny_upload.py`.

## Publikacja

Zmiany trafiają na main przez PR. Po scaleniu `pages.yml` testuje, buduje i publikuje stronę, a `worker.yml` wdraża Workera, gdy zmienił się katalog `worker/`. Zmiana w `kursy-tresc` uruchamia oba.

## Licencje

Kod: MIT (`LICENSE`). Treść kursów: wszelkie prawa zastrzeżone (`LICENSE-CONTENT`). Nazwa i logo House of EBM: `LICENSE-LOGO`.
