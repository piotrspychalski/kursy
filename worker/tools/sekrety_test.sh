#!/bin/sh
# Ustawia sekrety Workera w trybie testowym: SEKRET (losowy) i STRIPE_KEY (sk_test_ z .dev.vars). Uruchamia właściciel konta.
set -e
cd "$(dirname "$0")/.."
K="$(grep '^STRIPE_KEY=' .dev.vars | cut -d= -f2-)"
case "$K" in sk_test_*) ;; *) echo "W .dev.vars nie ma klucza sk_test_"; exit 1;; esac
openssl rand -hex 32 | npx --yes wrangler@4 secret put SEKRET
printf '%s' "$K" | npx --yes wrangler@4 secret put STRIPE_KEY
echo "Gotowe: SEKRET i STRIPE_KEY (test) ustawione."
