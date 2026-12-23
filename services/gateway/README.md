# gateway

La seule entrée du navigateur : elle reçoit le REST sur `/api/*` et appelle les services en gRPC. Elle ne stocke rien.

## Routes

| Route | Appelle |
|---|---|
| `GET /api/products?category=&page=1&pageSize=24` | `ListProducts` de `catalog` |
| `GET /api/products/:id` | `GetProduct` de `catalog` |

Une erreur a toujours la forme `{ "error": { "code", "message" } }`. La correspondance entre codes gRPC et HTTP est dans la [spec 01](../../docs/specs/01-architecture.md#routes-rest-de-la-gateway). Le détail d'une erreur 500 ou 503 reste dans les logs.

La gateway vérifie seulement que `page` et `pageSize` sont des entiers. `catalog` refuse les valeurs hors limites avec `INVALID_ARGUMENT`, qui devient un 400. Un appel gRPC échoue au bout de 2 secondes.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/main.ts` | démarrage, `/healthz` |
| `src/gateway.module.ts` | connexion aux services |
| `src/products.controller.ts` | routes des produits |
| `src/error.filter.ts` | erreurs gRPC vers HTTP |

## Variables

| Variable | Rôle |
|---|---|
| `CATALOG_GRPC_URL` | adresse gRPC de `catalog` |

## Lancer

`catalog` doit tourner (voir son [README](../catalog/README.md)).

```sh
pnpm --filter @kshop/gateway start   # HTTP sur 4001, /healthz sur 9040
pnpm --filter @kshop/gateway test    # sans Docker
curl localhost:4001/api/products
```
