# gateway

La seule entrée du navigateur : elle reçoit le REST sur `/api/*` et appelle les services en gRPC. Elle ne stocke rien.

## Routes

| Route | Appelle |
|---|---|
| `GET /api/products?category=&page=1&pageSize=24` | `ListProducts` de `catalog`, puis `GetStock` d'`inventory` |
| `GET /api/products/:id` | `GetProduct` de `catalog`, puis `GetStock` d'`inventory` |
| `GET /api/products/:id/recommendations` | `GetRecommendations` d'`analytics`, `GetProducts` de `catalog`, puis `GetStock` d'`inventory` |
| `GET /api/products/by-ids?ids=a,b` | `GetProducts` de `catalog`, puis `GetStock` d'`inventory` |
| `GET /api/search?q=&category=&filter=rarity:Rare&sort=price_asc&facets=rarity&page=1&pageSize=24` | `SearchProducts` de `search`, puis `GetStock` d'`inventory` |
| `GET /api/auth/login`, `GET /api/auth/callback`, `POST /api/auth/logout` | Keycloak, voir plus bas |
| `GET /api/auth/me` | aucun service : `email` et `isAdmin` de la personne connectée |
| `GET /api/cart` | `GetCart` de `cart` |
| `PUT /api/cart/items/:productId` | `SetItem` de `cart` |
| `DELETE /api/cart` | `ClearCart` de `cart` |
| `GET /api/collection?category=&page=1&pageSize=24` | `GetCollection` de `collection` |
| `GET /api/collection/:productId` | `GetOwnedQuantity` de `collection` |
| `PUT /api/collection/:productId` | `GetProduct` de `catalog`, puis `SetAddedQuantity` de `collection` |
| `POST /api/checkout` | `CreateOrder` d'`order`, puis `ClearCart` de `cart` |
| `GET /api/orders?page=1&pageSize=24` | `ListOrders` d'`order` |
| `GET /api/orders/:id` | `GetOrder` d'`order`, puis `GetPayment` de `payment` |
| `GET /api/auctions?productId=&page=1&pageSize=24` | `ListAuctions` d'`auction` |
| `GET /api/auctions/:id` | `GetAuction` d'`auction` |
| `POST /api/auctions/:id/bids` | `PlaceBid` d'`auction` |
| `POST /api/admin/auctions` | `CreateAuction` d'`auction` |
| `PUT /api/admin/products/:id/sale-mode` | `ListAuctions` d'`auction`, puis `SetSaleMode` de `catalog` |
| `GET /api/admin/stats` | `GetSalesStats` d'`analytics` |
| `PUT /api/admin/stock/:productId` | `SetStock` d'`inventory` |
| `GET /api/images/:key` | le bucket S3 ([ADR 0009](../../docs/adr/0009-images-servies-par-la-gateway.md)) |

Les corps et les réponses sont décrits dans la [spec 01](../../docs/specs/01-architecture.md#routes-rest-de-la-gateway).

L'achat, le panier, les commandes et la collection demandent d'être connecté (401 sinon). Les routes `admin` demandent le rôle `admin` (403 sinon). Les produits et les images sont ouverts à tous. Les enchères aussi, mais `OptionalUserGuard` transmet l'identité si elle est connue, pour que chacun reconnaisse ses offres. Offrir demande d'être connecté.

## Connexion

1. `/api/auth/login?to=/orders` retient la page où revenir, puis envoie le navigateur vers la page de Keycloak, avec un nombre au hasard, `state`.
2. La personne tape son mot de passe chez Keycloak. La gateway ne le voit jamais.
3. Keycloak renvoie le navigateur vers `/api/auth/callback`, avec un code et le même `state`. S'il est différent, quelqu'un d'autre a commencé cette connexion : elle est refusée.
4. La gateway échange le code contre deux jetons, directement avec Keycloak, et les range dans deux cookies.

| Cookie | Rôle | Durée |
|---|---|---|
| `access_token` | dit qui est la personne et son rôle, signé par Keycloak | 5 minutes |
| `refresh_token` | sert à demander de nouveaux jetons | 30 minutes, renouvelées avec `access_token` |

À chaque requête protégée, `UserGuard` vérifie `access_token` avec les clés publiques de Keycloak, sans l'appeler. Si ce jeton a expiré, il en demande un nouveau avec `refresh_token`.

Ces nouveaux jetons repartent dans les cookies de la réponse. Quand le navigateur demande une page à `web`, c'est `apps/web/proxy.ts` qui les lui transmet. Deux demandes au même moment peuvent alors utiliser le même `refresh_token`. Ne pas activer « Revoke Refresh Token » dans Keycloak : la seconde serait refusée.

Le choix des cookies est expliqué dans l'[ADR 0014](../../docs/adr/0014-connexion-par-la-gateway.md).

`login_verifier` protège le code de l'étape 3 (PKCE) : Keycloak reçoit d'abord son empreinte, puis exige sa valeur à l'étape 4. Un code volé ne sert donc à rien sans ce cookie.

## Erreurs

Si `inventory` ne répond pas, les produits s'affichent sans leur stock. Si `cart` ne répond pas après un achat, la commande est passée et le panier reste plein. Pour les autres services, une panne donne une erreur.

Une erreur a toujours la forme `{ "error": { "code", "message" } }`. La correspondance entre codes gRPC et HTTP est dans la même spec. Le détail d'une erreur 500 ou 503 reste dans les logs.

La gateway vérifie seulement le type des valeurs, par exemple que `page` est un entier. Les services refusent les valeurs hors limites avec `INVALID_ARGUMENT`, qui devient un 400. Un appel gRPC échoue au bout de 2 secondes.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/main.ts` | démarrage, `/healthz` |
| `src/gateway.module.ts` | connexion aux services |
| `src/auth.controller.ts` | connexion et déconnexion |
| `src/keycloak.ts` | appels à Keycloak, vérification du jeton |
| `src/session.ts` | cookies, routes réservées aux personnes connectées ou aux admins |
| `src/products.controller.ts` | routes des produits et de la recherche |
| `src/cart.controller.ts` | routes du panier |
| `src/auctions.controller.ts` | enchères et offres |
| `src/orders.controller.ts` | achat et commandes |
| `src/collection.controller.ts` | cartes possédées |
| `src/sales.controller.ts` | ouverture d'une enchère et remise en vente, pour les admins |
| `src/stats.controller.ts` | chiffres de vente, pour les admins |
| `src/stock.controller.ts` | modification du stock |
| `src/images.controller.ts` | images des produits |
| `src/error.filter.ts` | erreurs gRPC vers HTTP |

## Variables

| Variable | Rôle |
|---|---|
| `ANALYTICS_GRPC_URL`, `AUCTION_GRPC_URL`, `CART_GRPC_URL`, `CATALOG_GRPC_URL`, `COLLECTION_GRPC_URL`, `INVENTORY_GRPC_URL`, `ORDER_GRPC_URL`, `PAYMENT_GRPC_URL`, `SEARCH_GRPC_URL` | adresses gRPC des services |
| `KEYCLOAK_URL` | adresse du realm pour le navigateur, écrite aussi dans les jetons |
| `KEYCLOAK_INTERNAL_URL` | adresse du même realm pour la gateway |
| `KEYCLOAK_CLIENT_SECRET` | mot de passe de la gateway auprès de Keycloak |
| `SHOP_URL` | adresse de la boutique, où revenir après la connexion |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET` | bucket des images |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | clé S3, la lecture suffit |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | où envoyer les traces ; facultative, rien n'est envoyé sans elle |

## Lancer

`catalog` doit tourner (voir son [README](../catalog/README.md)). Les autres services ne servent qu'à leurs routes. Si le `.env` date d'avant Keycloak, y recopier les nouvelles lignes de `.env.example`.

```sh
pnpm --filter @kshop/gateway start   # HTTP sur 4001, /healthz sur 9040
pnpm --filter @kshop/gateway test    # sans Docker
curl localhost:4001/api/products
```

Les autres routes demandent une connexion, sur http://localhost:4000/api/auth/login. Pour mettre 5 exemplaires en vente avec le compte `admin@example.com`, coller ceci dans la console du navigateur :

```js
await fetch('/api/admin/stock/<id du produit>', {
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  body: '{"available":5}',
});
```
