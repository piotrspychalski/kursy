# kursy-dostep: logowanie i płatności kursów House of EBM

Cloudflare Worker bez zależności. Strona kursów zostaje statyczna (GitHub Pages), a ten Worker:

- **logowanie bez haseł**: link na e-mail (Resend) albo „Zaloguj przez Google”; sesja to podpisany token w `localStorage` (nagłówek `Authorization`, bez ciasteczek, więc działa między domenami);
- **dostęp do kursów**: kurs publiczny (EBM 001), kurs **po zalogowaniu** (lista `logowanie`, np. EBM 101/201, darmowy dla każdego zalogowanego) albo kurs **płatny** (lista `platne`);
- **płatności**: Stripe Checkout (BLIK, karta, Apple Pay). Do kupienia jest pojedynczy kurs (bezterminowo) albo pakiet wszystkich kursów płatnych na 12 miesięcy (`pakiety.rok`, `dni: 365`, jednorazowo, bez odnawiania; kolejny zakup przedłuża od końca obecnego). Kod obsługuje też abonamenty, ale w cenniku ich nie ma. Cennik jest w `produkty.json` (wspólny z `build.js`), więc w Stripe nie trzeba zakładać produktów;
- **wymogi konsumenckie**: przed kasą obowiązkowe pole „Żądam rozpoczęcia dostępu… przed upływem 14 dni… tracę prawo odstąpienia” (`zgoda14`, zapis w metadanych Stripe i w KV); po zapłacie e-mail z potwierdzeniem umowy (`trescPotwierdzenia`, sprzedawca ze zmiennej `SPRZEDAWCA`). Zgody na newsletter i informacje handlowe to osobne, niezaznaczone pola przy logowaniu, zapisywane z datą i źródłem, do zmiany w oknie konta;
- **zamknięta treść**: teksty, quizy i załączniki lekcji spoza podglądu wydaje tylko uprawnionym. Obrazki i załączniki idą przez podpisane linki (6 h), a filmy Bunny przez token authentication.

Treść kursów zamkniętych (po zalogowaniu i płatnych) jest w **prywatnym** repo `piotrspychalski/kursy-tresc` (`content/<slug>/…`), nie w tym publicznym. Kurs wolno dopisać do `platne` albo `logowanie` dopiero, gdy jego treść jest w kursy-tresc, a CI ma sekret `KURSY_TRESC_TOKEN` (inaczej budowa strony się zatrzyma).

Wdrożenie testowe: `https://kursy-dostep.kursy-dostep.workers.dev` (Stripe sandbox, KV `DOSTEP` 45aa480dab344273b7d091324359fed9).

| Plik | Co |
|---|---|
| `src/index.js` | Worker: API, Stripe, Google, Resend, podpisy |
| `produkty.json` | `platne`, `logowanie`, `podglad`, `produkty` (kursy), `pakiety` (`dni` = okres), opcjonalnie `abonamenty`; ceny w groszach |
| `tools/tresc.cjs` | z `$TRESC/content` (domyślnie `../../kursy-tresc`) robi `src/tresc.gen.js` i listę plików `src/pliki.txt` |
| `tools/wyslij_pliki.sh` | obrazki i załączniki zamkniętych lekcji → KV (`plik:<slug>/img|pliki/<nazwa>`, jedno `kv bulk put`); tylko nowe i zmienione pliki według skrótów w kluczu `pliki-manifest` (limit 1000 zapisów KV dziennie); `WSZYSTKIE=1` wgrywa wszystko |
| `tools/sekrety_test.sh` | ustawia `SEKRET` (losowy) i testowy `STRIPE_KEY` z `.dev.vars` |
| `src/certyfikaty.js` | zapis postępu i certyfikaty (próg quizu 70%, numer `HOEBM-<kurs>-<rr>-<6 znaków>`) |
| `tests/certyfikaty.js` | testy postępu i certyfikatów |
| `tests/worker.js` | testy (atrapy Stripe, KV, Google, Resend; przykładowy kurs w `tests/fixture/`) |
| `../src/app/09b-konto.js` | strona: przycisk konta, logowanie, oferta w zablokowanej lekcji i na stronie kursu, powrót z Checkout |
| `../.github/workflows/worker.yml` | testy, a na `main` wdrożenie (gdy są sekrety) |

## API

| | |
|---|---|
| `GET /api/produkty` | cennik i id klienta Google |
| `POST /api/zaloguj` `{email, wroc, hash, zgody}` | wysyła link `…/kursy/?zaloguj=<token>#/kurs` (20 min, max 5/h) |
| `POST /api/zaloguj/link` `{t}` · `POST /api/zaloguj/google` `{credential, zgody}` | sesja (60 dni); zapisuje wyrażone zgody |
| `GET /api/ja` | e-mail i dostęp |
| `POST /api/kup` `{produkt, wroc, hash, zgoda14: true}` | adres Stripe Checkout (`kurs:<slug>`, `pakiet:rok`); bez `zgoda14` błąd `brak_zgody_14` |
| `POST /api/kupiono` `{s}` | powrót z Checkout (`?kupiono=cs_…`): przyznaje dostęp i loguje |
| `POST /api/konto/portal` | Stripe Customer Portal (faktury, płatności) |
| `POST /api/konto/zgody` `{newsletter, marketing}` | zmiana zgód |
| `POST /api/konto/usun` `{potwierdz: true}` | usuwa konto; aktywny abonament anulowany od razu |
| `GET /api/tresc/<slug>` | zamknięte lekcje + podpisane filmy (tylko z dostępem) |
| `GET /api/plik/<slug>/img|pliki/<nazwa>?x=&p=` | obrazek lub załącznik (podpisany link) |
| `GET /api/postep/<kurs>` · `POST /api/postep/<kurs>` `{ukonczone, quizy}` | postęp na koncie (dopisywany, nigdy cofany); quizy ocenia serwer z odpowiedzi |
| `POST /api/certyfikat/<kurs>` `{imie}` | wystawia certyfikat ukończenia (raz; imię i nazwisko na stałe) i wysyła link e-mailem |
| `GET /api/certyfikat/<numer>` | publiczna weryfikacja (strona `houseofebm.com/certyfikat/?nr=…`) |
| `POST /api/stripe/webhook` | `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.*` |

## Oferta od 2026-12-13 (ceny robocze)

EBM 101 i 201 po 99 zł, EBM 302 249 zł (certyfikat w cenie kursu). „Ścieżka EBM” (101 + 201 + 302): jednorazowo 299 zł bezterminowo (`pakiety.sciezka`, pole `kursy`) albo abonament 29 zł/mies. (`abonamenty.sciezka-miesiac`) — tylko kartą, odnawiany automatycznie, anulowanie w Customer Portal (Konto → „Zarządzaj abonamentem”) ze skutkiem na koniec opłaconego okresu. Wymogi z regulaminu (§ 7 ust. 2–3, § 10), które spełnia kod: e-mail przy każdym pobraniu opłaty (`invoice.paid`, `subscription_cycle`) i przy nieudanej płatności (`invoice.payment_failed`); przy statusie `past_due` dostęp do 14 dni po terminie; usunięcie konta (`/api/konto/usun`) anuluje abonament od razu; po końcu abonamentu zostają kursy kupione osobno.

W Stripe (Dashboard, raz, przy starcie):
- **Webhook** na `https://<worker>/api/stripe/webhook`: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.*`, `invoice.paid`, `invoice.payment_failed` → sekret `STRIPE_WHSEC`.
- **Billing → Revenue recovery → Retries**: ponawianie przez 14 dni, potem „Cancel the subscription”.
- **Customer Portal**: włączone anulowanie (na koniec okresu), zmiana metody płatności, historia faktur.
- **Zmiana ceny abonamentu**: tylko z 30-dniowym uprzedzeniem e-mailem (regulamin); nowa cena w `produkty.json` dotyczy nowych zakupów, istniejące abonamenty zmienia się w Stripe.

## Lokalnie (Stripe w trybie testowym)

```bash
cp .dev.vars.wzor .dev.vars      # STRIPE_KEY=sk_test_…, SEKRET=dowolny długi tekst, DEV=1 (link logowania wraca w odpowiedzi)
npm run dev                      # Worker na http://localhost:8787 (strona na localhost sama go znajdzie)
node ../tools/serve.js 8751      # strona: http://localhost:8751/kursy/
node tests/worker.js
```

Karta testowa: `4242 4242 4242 4242`, dowolna przyszła data i CVC.

## Pierwsze wdrożenie (raz)

Kroki 1–3 są zrobione dla wersji testowej.

1. `npx wrangler@4 login`, a potem `npx wrangler@4 kv namespace create DOSTEP`. Zwrócone id wpisz do `wrangler.toml`.
2. Sekrety (wersja testowa: `sh tools/sekrety_test.sh`): `npx wrangler@4 secret put SEKRET` (losowy, np. `openssl rand -hex 32`), `STRIPE_KEY` (najpierw `sk_test_…`, potem `sk_live_…` albo klucz ograniczony), `STRIPE_WHSEC`, `RESEND_KEY`, `BUNNY_TOKEN_KEY`.
3. `npm run deploy` i `sh tools/wyslij_pliki.sh`. Adres `https://kursy-dostep.<konto>.workers.dev` wpisz jako `"api"` w `content/site.json`.
4. Stripe → Developers → Webhooks: endpoint `https://…workers.dev/api/stripe/webhook` ze zdarzeniami jak wyżej. Jego `whsec_…` zapisz jako `STRIPE_WHSEC`. W Stripe zapisz też ustawienia Customer Portal (Settings → Billing → Customer portal).
5. Resend: domena `houseofebm.com` (rekordy DKIM/SPF w OVH) i klucz API jako `RESEND_KEY`.
6. Google: Google Cloud → Credentials → OAuth client ID (Web), z autoryzowanymi źródłami JavaScript `https://houseofebm.com` i `http://localhost:8751`. Id klienta wpisz jako `GOOGLE_CLIENT_ID` w `wrangler.toml`.
7. Bunny (biblioteka 841137): Security → Token authentication. Klucz zapisz jako `BUNNY_TOKEN_KEY`. Wyłącz „direct play”. Włącz to dopiero po wdrożeniu Workera, bo inaczej filmy przestaną grać.
8. GitHub → kursy → Settings → Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `KURSY_TRESC_TOKEN`. Od tej pory `main` wdraża się sam.

## Certyfikaty: unieważnienie i usunięcie (ręcznie)

Rekord `cert:<numer>` w KV nie ma e-maila ani powiązania z kontem (Polityka prywatności 3.4, Regulamin § 8). Usunięcie konta kasuje postęp (`usunDaneKursanta`), certyfikat zostaje.

```bash
npx wrangler@4 kv key get --binding DOSTEP --remote "cert:HOEBM-302-26-XXXXXX"   # podgląd
npx wrangler@4 kv key put --binding DOSTEP --remote "cert:HOEBM-302-26-XXXXXX" '{…,"wazny":false}'   # unieważnienie: strona pokazuje „Certyfikat unieważniony”
npx wrangler@4 kv key delete --binding DOSTEP --remote "cert:HOEBM-302-26-XXXXXX"   # usunięcie (sprzeciw): strona pokazuje „Nie ma takiego certyfikatu”
```
