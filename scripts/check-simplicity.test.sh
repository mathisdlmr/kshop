#!/usr/bin/env bash
# Runs check-simplicity.sh on small fake repositories.
set -euo pipefail
check="$(cd "$(dirname "$0")" && pwd)/check-simplicity.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# expect <pass|fail> <name>: runs the check on $tmp/<name>.
expect() {
  if "$check" "$tmp/$2" >"$tmp/out" 2>&1; then result=pass; else result=fail; fi
  if [ "$result" != "$1" ]; then
    echo "$2: expected $1, got $result"
    cat "$tmp/out"
    exit 1
  fi
}

# new <name>: a repository with one valid service.
new() {
  mkdir -p "$tmp/$1/services/demo"
  touch "$tmp/$1/services/demo/README.md"
  echo 'package main' >"$tmp/$1/services/demo/main.go"
}

mkdir "$tmp/empty"
expect pass empty

new valid
seq 600 >"$tmp/valid/services/demo/main_test.go" # tests do not count
mkdir "$tmp/valid/importers"
echo pokemon >"$tmp/valid/importers/a.ts"
expect pass valid

new too-long
seq 501 >"$tmp/too-long/services/demo/service.go"
expect fail too-long

new no-readme
rm "$tmp/no-readme/services/demo/README.md"
expect fail no-readme

new theme-leak
echo '// Pokémon card' >>"$tmp/theme-leak/services/demo/main.go"
expect fail theme-leak

echo 'check-simplicity: 5 cases ok'
