#!/usr/bin/env bash
# Gives the local Garage a layout, the dev key of .env.example and the bucket. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/../.."

garage() { docker compose exec -T garage /garage "$@"; }
key=GK000000000000000000000000
secret=0000000000000000000000000000000000000000000000000000000000000000
bucket=kshop-images

node=$(garage node id -q | cut -d@ -f1)
layout=$(garage layout show)
# Version 0: no layout was ever applied, even if one is staged. The node cannot store anything yet.
if [[ $layout == *"layout version: 0"* ]]; then
  garage layout assign -z local -c 1G "$node"
  garage layout apply --version 1
fi
garage key info "$key" >/dev/null 2>&1 || garage key import --yes -n kshop-dev "$key" "$secret"
garage bucket info "$bucket" >/dev/null 2>&1 || garage bucket create "$bucket"
garage bucket allow --read --write "$bucket" --key "$key"
