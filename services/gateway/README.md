# gateway

La seule entrée du navigateur : elle reçoit le REST sur `/api/*` et appelle les services en gRPC. Elle ne stocke rien.

## Routes

| Route | Appelle |
|---|---|
| `GET /api/products?category=&page=1&pageSize=24` | `ListProducts` de `catalog`, puis `GetStock` d'`inventory` |
| `GET /api/products/:id` | `GetProduct` de `catalog`, puis `GetStock` d'`inventory` |
| `POST /api/checkout` | `CreateOrder` d'`order` |
| `GET /api/orders?page=1&pageSize=24` | `ListOrders` d'`order` |
| `GET /api/orders/:id` | `GetOrder` d'`order`, puis `GetPayment` de `payment` |
| `PUT /api/admin/stock/:productId` | `SetStock` d'`inventory` |
| `GET /api/images/:key` | le bucket S3 ([ADR 0009](../../docs/adr/0009-images-servies-par-la-gateway.md)) |

Les corps et les réponses sont décrits dans la [spec 01](../../docs/specs/01-architecture.md#routes-rest-de-la-gateway).

Jusqu'à Keycloak (M3), tout le monde est le même utilisateur de démonstration, et la route `admin` est ouverte à tous.

Si `inventory` ne répond pas, les produits s'affichent sans leur stock. Pour les autres services, une panne donne une erreur.

Une erreur a toujours la forme `{ "error": { "code", "message" } }`. La correspondance entre codes gRPC et HTTP est dans la même spec. Le détail d'une erreur 500 ou 503 reste dans les logs.

La gateway vérifie seulement le type des valeurs, par exemple que `page` est un entier. Les services refusent les valeurs hors limites avec `INVALID_ARGUMENT`, qui devient un 400. Un appel gRPC échoue au bout de 2 secondes.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/main.ts` | démarrage, `/healthz` |
| `src/gateway.module.ts` | connexion aux services |
| `src/products.controller.ts` | routes des produits |
| `src/orders.controller.ts` | achat et commandes |
| `src/stock.controller.ts` | modification du stock |
| `src/images.controller.ts` | images des produits |
| `src/error.filter.ts` | erreurs gRPC vers HTTP |

## Variables

| Variable | Rôle |
|---|---|
| `CATALOG_GRPC_URL`, `INVENTORY_GRPC_URL`, `ORDER_GRPC_URL`, `PAYMENT_GRPC_URL` | adresses gRPC des services |
| `DEMO_USER_ID`, `DEMO_USER_EMAIL` | l'utilisateur de démonstration |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET` | bucket des images |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | clé S3, la lecture suffit |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | où envoyer les traces ; facultative, rien n'est envoyé sans elle |

## Lancer

`catalog` doit tourner (voir son [README](../catalog/README.md)). Les autres services ne servent qu'à leurs routes. Si le `.env` date d'avant les commandes, y recopier les nouvelles lignes de `.env.example`.

```sh
pnpm --filter @kshop/gateway start   # HTTP sur 4001, /healthz sur 9040
pnpm --filter @kshop/gateway test    # sans Docker
curl localhost:4001/api/products

# Mettre 5 exemplaires en vente
curl -X PUT localhost:4001/api/admin/stock/<id du produit> \
  -H 'content-type: application/json' -d '{"available":5}'
```
