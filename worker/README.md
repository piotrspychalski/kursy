# kursy-dostep: logowanie i płatności kursów House of EBM

Cloudflare Worker bez zależności. Strona kursów zostaje statyczna (GitHub Pages), a ten Worker:

- **logowanie bez haseł**: link na e-mail (Resend) albo „Zaloguj przez Google”; sesja to podpisany token w `localStorage` (nagłówek `Authorization`, bez ciasteczek, więc działa między domenami);
- **dostęp do kursów**: kurs publiczny (EBM 001, kursy AI bez ceny), kurs **płatny** (lista `platne`: dziś EBM 101, 201 i 302) albo, opcjonalnie, kurs **po zalogowaniu** (lista `logowanie`, dziś pusta);
- **płatności**: Stripe Checkout (BLIK, karta, Apple Pay; abonament tylko kartą). Cennik jest w `produkty.json` (wspólny z `build.js`), więc w Stripe nie trzeba zakładać produktów. Oferta: sekcja „Oferta” niżej. Na produkcyjnym Workerze kasa działa tylko przy `SPRZEDAZ = "wlaczona"` (wrangler.toml) i kluczu `sk_live`; testowa kasa wyłącznie w trybie DEV (`wrangler dev`);
- **wymogi konsumenckie**: przed kasą obowiązkowe pole „Żądam rozpoczęcia dostępu… przed upływem 14 dni… tracę prawo odstąpienia” (`zgoda14`, zapis w metadanych Stripe i w KV); po zapłacie e-mail z potwierdzeniem umowy (`trescPotwierdzenia`, sprzedawca ze zmiennej `SPRZEDAWCA`). Przy logowaniu i zakupie wymagane „Akceptuję Regulamin” (wersja `REGULAMIN_WERSJA`, zapis wersji, daty i źródła). Jedna dobrowolna zgoda na newsletter (z wersją tekstu), do zmiany w oknie konta. W Koncie: odstąpienie od umowy dla konsultacji (do 14 dni, bez odbytych spotkań) i usunięcie konta. E-mail potwierdzenia ma w załącznikach PDF Regulaminu i formularza odstąpienia (`REGULAMIN_PDF`, `FORMULARZ_PDF`);
- **powiadomienia właściciela** (28.12.2026): e-mail na info@ (inny adres: zmienna `POWIADOMIENIA`) po założeniu konta (pierwsze logowanie; temat „Nowe konto: …”) i po zakupie (temat „Nowy zakup: …”, także kod −100%; zakup testowy Stripe z dopiskiem TEST). „Odpowiedz” pisze do kursanta. Odnowień abonamentu nie zgłaszamy, a konto założone przez zakup zgłasza tylko e-mail o zakupie. Błąd wysyłki nie blokuje logowania ani dostępu;
- **zamknięta treść**: teksty, quizy i załączniki lekcji spoza podglądu wydaje tylko uprawnionym. Obrazki i załączniki idą przez podpisane linki (6 h), a filmy Bunny przez token authentication.

Treść kursów zamkniętych (po zalogowaniu i płatnych) jest w **prywatnym** repo `piotrspychalski/kursy-tresc` (`content/<slug>/…`), nie w tym publicznym. Kurs wolno dopisać do `platne` (albo `logowanie`) dopiero, gdy jego treść jest w kursy-tresc, a CI ma sekret `KURSY_TRESC_TOKEN` (inaczej budowa strony się zatrzyma).

Produkcja: `https://kursy-dostep.kursy-dostep.workers.dev` (Stripe live od 14.12.2026, KV `DOSTEP` 45aa480dab344273b7d091324359fed9).

| Plik | Co |
|---|---|
| `src/index.js` | Worker: API, Stripe, Google, Resend, podpisy |
| `produkty.json` | `platne`, `logowanie`, `podglad`, `produkty` (kursy), `pakiety` (`dni` = okres), opcjonalnie `abonamenty`; ceny w groszach |
| `tools/tresc.cjs` | z `$TRESC/content` (domyślnie `../../kursy-tresc`) robi `src/tresc.gen.js` i listę plików `src/pliki.txt` |
| `tools/wyslij_pliki.sh` | obrazki i załączniki zamkniętych lekcji → KV (`plik:<slug>/img|pliki/<nazwa>`, jedno `kv bulk put`); tylko nowe i zmienione pliki według skrótów w kluczu `pliki-manifest` (limit 1000 zapisów KV dziennie); `WSZYSTKIE=1` wgrywa wszystko |
| `tools/konsultacje.cjs` | konsultacje kursanta: ile zostało, odnotowanie odbytej |
| `tools/archiwum.cjs` | skrócony zapis zakupów i zgód usuniętego konta (`arch:`), tylko odczyt: na wniosek tej osoby albo przy roszczeniu |
| `src/rabaty.js`, `src/najnizsza.js` | kody rabatowe i najniższa cena z 30 dni |
| `src/admin.js`, `src/recenzje.js` | panel `/admin/`, recenzje kursów |
| `src/edytor.js` | poprawki lekcji z przeglądarki i kursy robocze (tylko konto z `ADMINI`) |
| `src/certyfikaty.js` | zapis postępu i certyfikaty (próg quizu 70%, numer `HOEBM-<kurs>-<rr>-<6 znaków>`) |
| `tests/certyfikaty.js` | testy postępu i certyfikatów |
| `tests/worker.js` | testy (atrapy Stripe, KV, Google, Resend; przykładowy kurs w `tests/fixture/`) |
| `../src/app/09b-konto.js` | strona: przycisk konta, logowanie, oferta w zablokowanej lekcji i na stronie kursu, powrót z Checkout |
| `../.github/workflows/worker.yml` | testy, a na `main` wdrożenie (gdy są sekrety) |

## API

| | |
|---|---|
| `GET /api/produkty` | cennik, id klienta Google, wersja Regulaminu, `sprzedaz` (czy kasa otwarta) |
| `POST /api/zaloguj` `{email, wroc, hash, zgody, regulamin, jezyk}` | wysyła jednorazowy link `…/kursy/?zaloguj=<token>#/kurs` (20 min, max 5/h na adres, 30/h na IP) |
| `POST /api/zaloguj/link` `{t}` · `POST /api/zaloguj/google` `{credential, zgody, regulamin}` | sesja (60 dni, z wersją sesji); zapisuje zgody i akceptację Regulaminu |
| `POST /api/wyloguj` | wylogowanie na wszystkich urządzeniach (podbija wersję sesji `sv:<email>`) |
| `GET /api/ja` | e-mail i dostęp |
| `POST /api/kup` `{produkt, wroc, hash, zgoda14, zgodaUsluga, regulamin, kod, jezyk}` | adres Stripe Checkout (`kurs:<slug>`, `pakiet:<klucz>`, `abonament:<klucz>`, `usluga:<klucz>`); produkt cyfrowy bez `zgoda14`: `brak_zgody_14`; kasa zamknięta: 503 `sprzedaz_wkrotce`; 30/h na IP |
| `POST /api/kupiono` `{s}` | powrót z Checkout (`?kupiono=cs_…`): przyznaje dostęp; sesja tylko dla zalogowanego kupującego (to samo konto w `metadata.konto`), w innym razie link logowania na adres z płatności |
| `POST /api/konto/portal` | Stripe Customer Portal (faktury, płatności) |
| `POST /api/konto/zgody` `{newsletter}` | zmiana zgody na newsletter |
| `POST /api/konto/odstap` `{zakup, potwierdz: true}` | odstąpienie od umowy (konsultacje); e-mail do kupującego i na info@, zwrot ręcznie w Stripe |
| `POST /api/konto/usun` `{potwierdz: true}` | usuwa konto; wszystkie trwające abonamenty anulowane od razu, sesje unieważnione; zostaje skrócony zapis `arch:<email>:<znacznik>`, który nie daje dostępu i wygasa 31 grudnia po `ARCH_LAT` latach (`index.js`) |
| `POST /api/uwagi` `{zrodlo, tresc, email, gdzie, url, urzadzenie, jezyk, czas, pulapka}` | formularz „Zgłoś uwagę” (`zrodlo`: `kursy`, `surgitome` albo `surgitome-study`; SURGITOME także `identyfikatory`, STUDY `wersja`): e-mail na info@, bez zapisu w KV i w logach; 60/h na IP |
| `POST /api/ankieta` `{kod, pola, data}` | odpowiedzi ankiety SURGITOME-STUDY: e-mail na info@ z pełnym JSON w polu `data` (do 500 tys. znaków, dłuższe = błąd 413), bez zapisu w KV i w logach; 60/h na IP |
| `GET /api/tresc/<slug>` | zamknięte lekcje + podpisane filmy (tylko z dostępem); quizy bez kluczy (`ok`) i wyjaśnień (`why`) |
| `GET /api/plik/<slug>/img|pliki/<nazwa>?x=&p=` | obrazek lub załącznik (podpisany link) |
| `GET /api/postep/<kurs>` · `POST /api/postep/<kurs>` `{ukonczone, quizy}` | postęp na koncie (dopisywany, nigdy cofany); quizy ocenia serwer z odpowiedzi |
| `POST /api/quiz/<kurs>/<lekcja>` `{odp}` | ocena quizu na serwerze: `{dobrze, z, wyniki, zaliczony, najlepszy}`; klucz (`poprawne`) i wyjaśnienia (`why`) dopiero po zaliczeniu (≥ 70%); zalogowany z dostępem: zapis wyniku; kurs publiczny bez logowania: sama ocena |
| `POST /api/certyfikat/<kurs>` `{imie}` | wystawia certyfikat ukończenia (raz; imię i nazwisko na stałe) i wysyła link e-mailem |
| `GET /api/certyfikat/<numer>` | publiczna weryfikacja (strona `houseofebm.com/certyfikat/?nr=…`) |
| `POST /api/stripe/webhook` | `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.*`, `invoice.paid`, `invoice.payment_failed`, `charge.refunded` |

## Oferta (z `produkty.json`, stan 14.12.2026)

- Kursy: EBM 101 i 201 po 99 zł, EBM 302 249 zł (certyfikat w cenie). EBM 001 i kursy AI bez ceny (publiczne).
- „Ścieżka EBM” (101 + 201 + 302): jednorazowo 299 zł, bezterminowo (`pakiety.sciezka`, pole `kursy`).
- Pakiet roczny: wszystkie kursy płatne przez 365 dni, 499 zł jednorazowo, bez odnawiania, z bezpłatną konsultacją 1 h (`pakiety.rok`, `dni: 365`, `konsultacje: 1`; kolejny zakup przedłuża od końca obecnego).
- Abonament „wszystkie kursy (EBM i AI)”: 59 zł/mies., na stronach angielskich €19/mies. (`abonamenty.wszystko`, `cena_eur`), tylko kartą, odnawiany automatycznie, anulowanie w Customer Portal (Konto → „Zarządzaj abonamentem”) ze skutkiem na koniec opłaconego okresu.
- Konsultacje: 1 h 399 zł, pakiet 5 × 1 h 1499 zł (`uslugi`); własne, dobrowolne pole 14 dni (`zgodaUsluga`); zużycie odnotowuje właściciel (`tools/konsultacje.cjs`).

Ceny ustalają sesje PRICING i NADZÓR; ten plik tylko je opisuje. Wymogi z regulaminu, które spełnia kod: e-mail przy każdym pobraniu opłaty (`invoice.paid`) i przy nieudanej płatności (`invoice.payment_failed`); przy statusie `past_due` dostęp do 14 dni po terminie; usunięcie konta anuluje abonament od razu; po końcu abonamentu zostają kursy kupione osobno. Stripe nie wystawia faktur (sprzedawca zwolniony z VAT); e-mail mówi o fakturze na żądanie.

W Stripe (Dashboard, raz, przy starcie):
- **Webhook** na `https://<worker>/api/stripe/webhook`: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.*`, `invoice.paid`, `invoice.payment_failed`, `charge.refunded` → sekret `STRIPE_WHSEC`.
- **Billing → Revenue recovery → Retries**: ponawianie przez 14 dni, potem „Cancel the subscription”.
- **Customer Portal**: włączone anulowanie (na koniec okresu), zmiana metody płatności, historia faktur.
- **Zmiana ceny abonamentu**: tylko z 30-dniowym uprzedzeniem e-mailem (regulamin); nowa cena w `produkty.json` dotyczy nowych zakupów, istniejące abonamenty zmienia się w Stripe.

## Lokalnie (Stripe w trybie testowym)

```bash
cp .dev.vars.wzor .dev.vars      # STRIPE_KEY=sk_test_…, SEKRET=dowolny długi tekst, DEV=1 (link logowania wraca w odpowiedzi)
npm run dev                      # Worker na http://localhost:8787; w trybie DEV localhost jest dozwolonym adresem i kasa testowa działa
                                 # (strona szuka Workera pod "api" z content/site.json; do testów lokalnych zbuduj ją bez "api")
node ../tools/serve.js 8751      # strona: http://localhost:8751/kursy/
npm test                         # worker, certyfikaty, recenzje, edytor
```

Karta testowa: `4242 4242 4242 4242`, dowolna przyszła data i CVC.

## Pierwsze wdrożenie (raz)

Wszystkie kroki są zrobione (produkcja działa); lista zostaje na wypadek stawiania Workera od nowa.

1. `npx wrangler@4 login`, a potem `npx wrangler@4 kv namespace create DOSTEP`. Zwrócone id wpisz do `wrangler.toml`.
2. Sekrety: `npx wrangler@4 secret put SEKRET` (losowy, np. `openssl rand -hex 32`), `STRIPE_KEY` (najpierw `sk_test_…`, potem `sk_live_…` albo klucz ograniczony), `STRIPE_WHSEC`, `RESEND_KEY`, `BUNNY_TOKEN_KEY`.
3. `npm run deploy` i `sh tools/wyslij_pliki.sh`. Adres `https://kursy-dostep.<konto>.workers.dev` wpisz jako `"api"` w `content/site.json`.
4. Stripe → Developers → Webhooks: endpoint `https://…workers.dev/api/stripe/webhook` ze zdarzeniami jak wyżej. Jego `whsec_…` zapisz jako `STRIPE_WHSEC`. W Stripe zapisz też ustawienia Customer Portal (Settings → Billing → Customer portal).
5. Resend: domena `houseofebm.com` (rekordy DKIM/SPF w OVH) i klucz API jako `RESEND_KEY`.
6. Google: Google Cloud → Credentials → OAuth client ID (Web), z autoryzowanymi źródłami JavaScript `https://houseofebm.com` i `http://localhost:8751`. Id klienta wpisz jako `GOOGLE_CLIENT_ID` w `wrangler.toml`.
7. Bunny (biblioteka 841137): Security → Token authentication. Klucz zapisz jako `BUNNY_TOKEN_KEY`. Wyłącz „direct play”. Włącz to dopiero po wdrożeniu Workera, bo inaczej filmy przestaną grać.
8. GitHub → kursy → Settings → Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `KURSY_TRESC_TOKEN`. Od tej pory `main` wdraża się sam.

## Certyfikaty: unieważnienie i usunięcie (ręcznie)

Rekord `cert:<numer>` w KV nie ma e-maila ani powiązania z kontem (Polityka prywatności 3.4, Regulamin § 8). Usunięcie konta kasuje postęp (`usunDaneKursanta`), certyfikat zostaje.

Unieważnienie na prośbę osoby usuwa też jej dane: w rekordzie zostaje tylko `{nr, wazny: false, lang}`. Nie zmieniaj ręcznie samego pola `wazny`, bo imię i nazwisko zostałyby w bazie.

```bash
node tools/uniewaznij-certyfikat.cjs HOEBM-302-26-XXXXXX                # podgląd, nic nie zmienia
node tools/uniewaznij-certyfikat.cjs HOEBM-302-26-XXXXXX --uniewaznij   # nie da się cofnąć; strona pokazuje „Certyfikat unieważniony”
npx wrangler@4 kv key delete --binding DOSTEP --remote "cert:HOEBM-302-26-XXXXXX"   # usunięcie (sprzeciw): strona pokazuje „Nie ma takiego certyfikatu”
```

Po unieważnieniu i po usunięciu konto nie pokazuje tego certyfikatu. Kursant, który ma dostęp i ukończony kurs, może wystawić nowy, z nowym numerem.

## Bezpieczeństwo (audyt 14.12.2026)

- Adresy powrotu i CORS tylko z `SITE` (houseofebm.com, www); `SITE_FORMULARZE` (piotrspychalski.pl) działa tylko dla `/api/uwagi` i `/api/ankieta`; localhost wyłącznie w trybie DEV. `DEV` jest tylko w `.dev.vars`; na produkcji `npx wrangler secret list` nie może go pokazać.
- Sesja po zakupie tylko dla zalogowanego kupującego (`metadata.konto`); e-mail wpisany w Stripe niczego nie dowodzi.
- Link logowania jednorazowy (`ul:<podpis>`), z losowym składnikiem. Wersja sesji `sv:<email>`: wylogowanie wszędzie i usunięcie konta unieważniają wydane sesje; klucz wygasa po 61 dniach.
- Limit zapytań na IP (`ip:<trasa>:<skrót>`, 1 h): `/api/zaloguj`, `/api/zaloguj/google`, `/api/kup` po 30, `/api/uwagi` i `/api/ankieta` po 60. W KV tylko skrót adresu.
- Logi bez adresów e-mail.
- Nagłówki każdej odpowiedzi: HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- CI: `KURSY_TRESC_TOKEN` tylko w kroku checkout kursy-tresc; job widzi jedynie `MA_TRESC` (true/false).
