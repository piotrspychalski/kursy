#!/bin/sh
# Zakłada webhook Stripe (tryb testowy) dla Workera i zapisuje jego sekret jako STRIPE_WHSEC w Cloudflare.
# Uruchamia właściciel konta. Klucz sk_test_ z .dev.vars (inna ścieżka: DEV_VARS=…); adres: ADRES=… (domyślnie workers.dev).
# Sekret webhooka nie jest wyświetlany: idzie prosto z odpowiedzi Stripe do `wrangler secret put`.
set -e
cd "$(dirname "$0")/.."
PLIK="${DEV_VARS:-.dev.vars}"
ADRES="${ADRES:-https://kursy-dostep.kursy-dostep.workers.dev}/api/stripe/webhook"
K="$(grep '^STRIPE_KEY=' "$PLIK" | cut -d= -f2-)"
case "$K" in sk_test_*) ;; *) echo "W $PLIK nie ma klucza sk_test_"; exit 1;; esac

# Jeden webhook na adres: istniejącego sekretu Stripe nie pokaże drugi raz, więc go nie dublujemy
JEST="$(curl -s -u "$K:" 'https://api.stripe.com/v1/webhook_endpoints?limit=100' | ADRES="$ADRES" node -e '
  let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
    const d = JSON.parse(s); if (d.error) { console.error("Stripe:", d.error.message); process.exit(1); }
    const e = d.data.find(x => x.url === process.env.ADRES); console.log(e ? e.id : ""); });')"
if [ -n "$JEST" ]; then echo "Webhook na $ADRES już jest ($JEST). Usuń go w Stripe (Developers → Webhooks) i uruchom ponownie."; exit 1; fi

W="$(curl -s -u "$K:" https://api.stripe.com/v1/webhook_endpoints \
  -d url="$ADRES" -d api_version=2024-06-20 -d description="Kursy House of EBM (Worker kursy-dostep)" \
  -d 'enabled_events[]=checkout.session.completed' \
  -d 'enabled_events[]=checkout.session.async_payment_succeeded' \
  -d 'enabled_events[]=customer.subscription.created' \
  -d 'enabled_events[]=customer.subscription.updated' \
  -d 'enabled_events[]=customer.subscription.deleted' \
  -d 'enabled_events[]=customer.subscription.paused' \
  -d 'enabled_events[]=customer.subscription.resumed' \
  -d 'enabled_events[]=invoice.paid' \
  -d 'enabled_events[]=invoice.payment_failed' \
| node -e '
  let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
    const d = JSON.parse(s); if (d.error || !d.secret) { console.error("Stripe:", d.error ? d.error.message : "brak sekretu"); process.exit(1); }
    console.error("Webhook założony:", d.id); process.stdout.write(d.secret); });')"
case "$W" in whsec_*) ;; *) echo "Nie dostałem sekretu webhooka, STRIPE_WHSEC bez zmian."; exit 1;; esac
printf '%s' "$W" | npx --yes wrangler@4 secret put STRIPE_WHSEC
echo "Gotowe: webhook w Stripe (test) i STRIPE_WHSEC w Workerze."
