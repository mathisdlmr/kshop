#!/usr/bin/env bash
# Runs one load test: tests/load/run.sh visits|orders [k6 options]. See README.md.
set -euo pipefail
cd "$(dirname "$0")"
test=${1:?visits or orders}
shift
docker run --rm -i --network host -v "$PWD:/load:ro" -v "$PWD/../../contracts/proto:/contracts:ro" \
  grafana/k6:2.4.0 run "$@" "/load/$test.js"
