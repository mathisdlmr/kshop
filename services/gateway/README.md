# gateway

La seule entrée du navigateur : elle reçoit le REST sur `/api/*` et appelle les services en gRPC. Elle ne stocke rien.

## Routes

| Route | Appelle |
|---|---|
| `GET /api/products?category=&page=1&pageSize=24` | `ListProducts` de `catalog` |
| `GET /api/products/:id` | `GetProduct` de `catalog` |
| `GET /api/images/:key` | le bucket S3 ([ADR 0009](../../docs/adr/0009-images-servies-par-la-gateway.md)) |

Une erreur a toujours la forme `{ "error": { "code", "message" } }`. La correspondance entre codes gRPC et HTTP est dans la [spec 01](../../docs/specs/01-architecture.md#routes-rest-de-la-gateway). Le détail d'une erreur 500 ou 503 reste dans les logs.

La gateway vérifie seulement que `page` et `pageSize` sont des entiers. `catalog` refuse les valeurs hors limites avec `INVALID_ARGUMENT`, qui devient un 400. Un appel gRPC échoue au bout de 2 secondes.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/main.ts` | démarrage, `/healthz` |
| `src/gateway.module.ts` | connexion aux services |
| `src/products.controller.ts` | routes des produits |
| `src/images.controller.ts` | images des produits |
| `src/error.filter.ts` | erreurs gRPC vers HTTP |

## Variables

| Variable | Rôle |
|---|---|
| `CATALOG_GRPC_URL` | adresse gRPC de `catalog` |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET` | bucket des images |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | clé S3, la lecture suffit |

## Lancer

`catalog` doit tourner (voir son [README](../catalog/README.md)).

```sh
pnpm --filter @kshop/gateway start   # HTTP sur 4001, /healthz sur 9040
pnpm --filter @kshop/gateway test    # sans Docker
curl localhost:4001/api/products
```
