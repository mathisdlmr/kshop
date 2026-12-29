#!/usr/bin/env bash
# One database and one user per service, as on the cluster (ADR 0007).
# Postgres runs this only on an empty volume. To add the database of a new service to an old one:
#   docker compose exec -T postgres bash -s inventory < deploy/local/postgres-init.sh
set -euo pipefail

for service in ${@:-catalog order inventory payment notification collection analytics auction}; do
  psql -v ON_ERROR_STOP=1 -U postgres <<SQL
-- CREATEDB is for local dev only: \`prisma migrate dev\` creates a temporary database.
CREATE USER "$service" CREATEDB PASSWORD '$service';
CREATE DATABASE "$service" OWNER "$service";
-- By default every user can connect to every database.
REVOKE CONNECT ON DATABASE "$service" FROM PUBLIC;
SQL
done
