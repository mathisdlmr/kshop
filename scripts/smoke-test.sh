#!/usr/bin/env bash
# Checks the shop started by `docker compose --profile shop up -d --wait`, with one made-up card.
set -euo pipefail
cd "$(dirname "$0")/.."

# Prints the body of a page, and fails on an HTTP error.
get() { curl --silent --show-error --fail --max-time 10 "http://localhost:4000$1"; }

docker compose exec -T postgres psql -q -U catalog -d catalog <<'SQL'
INSERT INTO products (id, sku, name, price_cents, image_url, category, sale_mode)
VALUES (gen_random_uuid(), 'smoke-test', 'Smoke test', 123, '/api/images/none.webp', 'Smoke test', 'direct')
ON CONFLICT (sku) DO NOTHING;
SQL
trap 'docker compose exec -T postgres psql -q -U catalog -d catalog -c "DELETE FROM products WHERE sku = '\''smoke-test'\''"' EXIT

# Browser -> web -> gateway -> catalog -> PostgreSQL.
page=$(get '/cards?category=Smoke%20test')
grep -q '1,23' <<<"$page" || { echo "FAIL the card is not on the page"; exit 1; }
echo "ok the page shows the card"

# Browser -> web -> gateway -> Garage. The message proves that the bucket answered: a bare 404 could
# come from Next.js.
body=$(curl --silent --show-error --max-time 10 http://localhost:4000/api/images/none.webp)
grep -q 'no image none.webp' <<<"$body" || { echo "FAIL the bucket did not answer: ${body:0:300}"; exit 1; }
echo "ok the bucket answers"
