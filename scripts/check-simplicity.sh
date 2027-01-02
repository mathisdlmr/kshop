#!/usr/bin/env bash
# Checks the rules of docs/specs/05-regles-de-code.md that a script can check.
# Usage: scripts/check-simplicity.sh [repo-root]
set -euo pipefail
cd "${1:-$(dirname "$0")/..}"

max_lines=500
max_lines_gateway=1000 # it has the routes of every service, and the login
max_lines_order=600   # it leads every order to its end, bought or won
status=0
fail() { echo "FAIL $1"; status=1; }

# Source files written by hand: no dependency, build output, generated code, test or migration.
sources() {
  find "$1" \( -name node_modules -o -name .venv -o -name dist -o -name generated -o -name migrations -o -name test \) -prune -o \
    -type f \( -name '*.ts' -o -name '*.go' -o -name '*.py' \) \
    ! -name '*.test.ts' ! -name '*_test.go' ! -name 'test_*.py' -print0
}

for service in services/*/; do
  [ -d "$service" ] || continue
  lines=$(sources "$service" | xargs -0 -r cat | grep -c '[^[:space:]]' || true)
  echo "$service $lines lines"
  limit=$max_lines
  [ "$service" != services/gateway/ ] || limit=$max_lines_gateway
  [ "$service" != services/order/ ] || limit=$max_lines_order
  [ "$lines" -le "$limit" ] || fail "$service has $lines lines, the limit is $limit"
  [ -f "$service/README.md" ] || fail "$service has no README.md"
done

# The shop must work with another catalogue: only importers/ and themes/ know these words.
for dir in services packages contracts apps; do
  [ -d "$dir" ] || continue
  if grep -rniE 'pok(e|é)mon|scryfall|arcmage' "$dir" --exclude-dir={node_modules,.venv,dist,.next} ||
    find "$dir" \( -name node_modules -o -name .venv -o -name dist -o -name .next \) -prune -o -iname '*pokemon*' -print | grep .; then
    fail "the theme leaks into $dir/ (lines above)"
  fi
done

exit $status
