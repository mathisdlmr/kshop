# syntax=docker/dockerfile:1
# Every image: one common build per language, then one stage per image.
#   docker build --target gateway .
ARG NODE_IMAGE=node:22-trixie-slim
ARG PYTHON_IMAGE=python:3.15-slim-trixie

FROM ${NODE_IMAGE} AS build
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
COPY . .
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
RUN pnpm --filter "./services/*" --filter "./importers/*" --filter "./apps/*" build
# Copies each service with its production dependencies only.
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
  pnpm --filter @kshop/catalog deploy --prod --legacy /out/catalog && \
  pnpm --filter @kshop/order deploy --prod --legacy /out/order && \
  pnpm --filter @kshop/cart deploy --prod --legacy /out/cart && \
  pnpm --filter @kshop/notification deploy --prod --legacy /out/notification && \
  pnpm --filter @kshop/auction deploy --prod --legacy /out/auction && \
  pnpm --filter @kshop/gateway deploy --prod --legacy /out/gateway && \
  pnpm --filter @kshop/importer-pokemon-tcg deploy --prod --legacy /out/importers/pokemon-tcg && \
  pnpm --filter @kshop/importer-magic deploy --prod --legacy /out/importers/magic && \
  pnpm --filter @kshop/importer-arcmage deploy --prod --legacy /out/importers/arcmage
# Prisma downloads its migration engine on first use, but the final image is read-only: do it now.
RUN pnpm --filter @kshop/catalog exec prisma version && \
  cp /root/.cache/prisma/master/*/*/schema-engine /out/catalog/ && \
  cp /out/catalog/schema-engine /out/order/ && \
  cp /out/catalog/schema-engine /out/notification/ && \
  cp /out/catalog/schema-engine /out/auction/

FROM ${NODE_IMAGE} AS runtime
# npm is never used at runtime, and its dependencies often have known vulnerabilities.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx
ENV NODE_ENV=production
# The files belong to root: the services can read them, not change them.
USER 1000

FROM runtime AS catalog
WORKDIR /app
COPY --from=build /out/catalog .
ENV PRISMA_SCHEMA_ENGINE_BINARY=/app/schema-engine
# Migrations: node node_modules/prisma/build/index.js migrate deploy
CMD ["node", "dist/main.js"]

FROM runtime AS order
WORKDIR /app
COPY --from=build /out/order .
ENV PRISMA_SCHEMA_ENGINE_BINARY=/app/schema-engine
# Migrations: the same command as catalog
CMD ["node", "dist/main.js"]

FROM runtime AS cart
WORKDIR /app
COPY --from=build /out/cart .
CMD ["node", "dist/main.js"]

FROM runtime AS notification
WORKDIR /app
COPY --from=build /out/notification .
ENV PRISMA_SCHEMA_ENGINE_BINARY=/app/schema-engine
# Migrations: the same command as catalog
CMD ["node", "dist/main.js"]

FROM runtime AS auction
WORKDIR /app
COPY --from=build /out/auction .
ENV PRISMA_SCHEMA_ENGINE_BINARY=/app/schema-engine
# Migrations: the same command as catalog
CMD ["node", "dist/main.js"]

FROM runtime AS gateway
WORKDIR /app
COPY --from=build /out/gateway .
CMD ["node", "dist/main.js"]

# The importer and web read themes/ two folders above their own, as in the repository.
FROM runtime AS importer
COPY themes /app/themes
COPY --from=build /out/importers /app/importers
# The working directory chooses the importer. Set names or --all can follow.
WORKDIR /app/importers/pokemon-tcg
ENTRYPOINT ["node", "dist/main.js"]

FROM runtime AS web
WORKDIR /app/apps/web
COPY themes /app/themes
# Next.js gathers the server and the few dependencies it needs in "standalone".
COPY --from=build /repo/apps/web/.next/standalone /app
COPY --from=build /repo/apps/web/.next/static .next/static
ENV HOSTNAME=0.0.0.0 PORT=4000
CMD ["node", "server.js"]

FROM golang:1.27-alpine AS go-build
WORKDIR /repo
COPY go.mod go.sum ./
RUN go mod download
COPY contracts/gen/go contracts/gen/go
COPY packages/go-kit packages/go-kit
COPY services services
# Without cgo, the program needs no library from the system.
RUN CGO_ENABLED=0 go build -o /out/ ./services/...

FROM alpine:3.25 AS go-runtime
# Security fixes published since the image was built.
RUN apk upgrade --no-cache
USER 1000

FROM go-runtime AS inventory
COPY --from=go-build /out/inventory /usr/local/bin/
# Migrations: inventory migrate
CMD ["inventory"]

FROM go-runtime AS payment
COPY --from=go-build /out/payment /usr/local/bin/
# Migrations: payment migrate
CMD ["payment"]

FROM go-runtime AS collection
COPY --from=go-build /out/collection /usr/local/bin/
# Migrations: collection migrate
CMD ["collection"]

FROM go-runtime AS search
COPY --from=go-build /out/search /usr/local/bin/
CMD ["search"]

FROM go-runtime AS outbox-relay
COPY --from=go-build /out/outbox-relay /usr/local/bin/
CMD ["outbox-relay"]

# Not Alpine: confluent-kafka is published without its C library for it.
FROM ${PYTHON_IMAGE} AS python-build
COPY services/analytics/requirements.txt .
RUN pip install --no-cache-dir --only-binary :all: --target /out -r requirements.txt

FROM ${PYTHON_IMAGE} AS analytics
# pip is never used at runtime.
RUN pip uninstall --yes --root-user-action ignore pip
WORKDIR /app
COPY --from=python-build /out /deps
COPY contracts/gen/python /contracts
COPY services/analytics .
ENV PYTHONPATH=/deps:/contracts
USER 1000
# Migrations: python main.py migrate
CMD ["python", "main.py"]
