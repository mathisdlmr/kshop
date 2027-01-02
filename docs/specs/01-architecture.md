# Architecture

```mermaid
flowchart LR
  nav[Navigateur] --> web[web<br/>Next.js]
  nav -->|REST /api| gw[gateway<br/>NestJS]
  gw -->|gRPC| catalog & order & cart
  order -->|gRPC : prix| catalog
  order <-->|RabbitMQ| inventory & payment
  order -->|RabbitMQ| notification
  auction -->|gRPC : mode de vente| catalog
  auction -->|RabbitMQ| order
  catalog & order -->|Kafka| k[(topics)]
  k --> search & collection & analytics
```

La gateway appelle aussi `inventory`, `payment`, `search`, `collection`, `analytics` et `auction` en gRPC. Ces appels ne sont pas dessinés, ni ceux de l'importeur : `catalog` et `inventory` en gRPC, Garage en S3, TCGdex et PokeAPI sur Internet. Les flèches RabbitMQ et Kafka passent toutes par la table outbox du service émetteur et par `outbox-relay`.

## Services

Chaque service possède ses données. Aucun ne lit la base d'un autre.

| Service | Rôle | Langage | Stockage | Jalon |
|---|---|---|---|---|
| `web` | Boutique et petite page d'administration | Next.js | aucun | M1 |
| `gateway` | Reçoit le REST, vérifie le jeton, appelle les services en gRPC, sert les images | NestJS | aucun | M1 |
| `catalog` | Produits, prix, images, catégories | NestJS | PostgreSQL | M1 |
| `order` | Commandes et pilotage de la saga | NestJS | PostgreSQL | M2 |
| `inventory` | Stock disponible et stock réservé | Go | PostgreSQL | M2 |
| `payment` | Paiement simulé : succès, refus, lenteur | Go | PostgreSQL | M2 |
| `outbox-relay` | Publie les messages de la table outbox. Une instance par base, une seule image | Go | celle du service | M2 |
| `cart` | Panier avec expiration | NestJS | Redis | M3 |
| `notification` | Envoi d'emails | NestJS | PostgreSQL | M3 |
| `search` | Recherche et filtres | Go | Meilisearch | M4 |
| `collection` | Cartes possédées par un utilisateur | Go | PostgreSQL | M4 |
| `analytics` | Ventes, produits populaires, « souvent achetées ensemble » | Python | PostgreSQL | M4 |
| `auction` | Enchères à durée limitée | NestJS | PostgreSQL | M5 |

Keycloak (M3) gère l'inscription, la connexion et les rôles. L'identifiant utilisateur est le champ `sub` du jeton.

## Quel outil pour quelle communication

| Outil | Quand l'utiliser | Exemple |
|---|---|---|
| REST | Entre le navigateur et la gateway | `POST /api/checkout` |
| gRPC | Un service a besoin d'une réponse tout de suite | `order` demande les prix à `catalog` |
| RabbitMQ | Demander une action à un service précis | « Réserve cette carte » |
| Kafka | Annoncer un fait que plusieurs services peuvent lire et relire | « Commande confirmée » |

Un même message ne passe jamais par les deux brokers.

## Opérations gRPC

Trois ou quatre opérations par service au maximum, sauf `catalog`, qui en a cinq depuis les enchères. Le fichier `contracts/proto/kshop/<service>/v1/<service>.proto` est écrit et relu avant le code. Les montants sont en centimes d'euro (`int64`, suffixe `_cents`). `attributes` voyage en JSON dans une chaîne, `attributes_json` : c'est plus simple à lire et à déboguer que le type `Struct` de Protobuf, dans les trois langages.

Les services NestJS chargent les `.proto` au démarrage avec `longs: Number` et `defaults: true`. Sans ces options, les objets reçus ne correspondent pas aux types générés.

| Service | Opération | Entrée | Sortie |
|---|---|---|---|
| `catalog` | `GetProduct` | `id` | un produit, ou `NOT_FOUND` |
| | `GetProducts` | liste d'`id` (100 au plus) | les produits trouvés, même masqués, sans erreur pour les absents |
| | `ListProducts` | `category?`, `page`, `page_size` (100 au plus) | produits visibles, `total`, `categories` (toutes celles qui ont un produit visible, avec leur nombre de produits, l'image du premier et leur logo s'il existe) |
| | `UpsertProduct` | un produit sans `id`, identifié par `sku`. `sale_mode` est facultatif : `direct` à la création, inchangé à la mise à jour | le produit avec son `id` |
| | `SetSaleMode` | `id`, `sale_mode` | le produit. Ne change que le mode de vente |
| | `SetCategoryLogo` | `category`, `logo_url` | rien. Remplace le logo de la catégorie |
| `order` | `CreateOrder` | `idempotency_key`, lignes (`product_id`, `quantity`), `payment_method` | la commande `PENDING` |
| | `GetOrder` | `id` | la commande et ses lignes. `NOT_FOUND` si elle est à quelqu'un d'autre |
| | `ListOrders` | `page`, `page_size` (100 au plus) | les commandes de l'utilisateur, la plus récente d'abord, et `total` |
| `inventory` | `GetStock` | liste de `product_id` | `available` et `reserved` par produit. Un produit sans stock enregistré est absent de la réponse, ce qui le distingue d'un stock à 0 |
| | `SetStock` | `product_id`, `available` (0 ou plus) | le stock. La valeur est absolue et ne touche pas `reserved` |
| `payment` | `GetPayment` | `order_id` | statut, montant, motif de refus. `NOT_FOUND` tant que le paiement n'est ni accepté ni refusé, et toujours pour une commande sans stock : la gateway y lit « pas de paiement », pas une erreur |
| `cart` | `GetCart` | rien : l'utilisateur vient des métadonnées | `product_id` et quantités, vide sans panier |
| | `SetItem` | `product_id`, `quantity` (0 à 99, 0 retire le produit) | le panier entier. `FAILED_PRECONDITION` au-delà de 100 produits différents |
| | `ClearCart` | rien | rien |
| `search` | `SearchProducts` | `text`, `category`, `filters[]` (attribut et valeurs acceptées), `sort`, `page`, `page_size` (100 au plus), `facet_keys[]` | produits visibles, `total`, et pour chaque attribut demandé ses valeurs avec leur nombre de produits, sans tenir compte du filtre sur ce même attribut |
| `collection` | `GetCollection` | `category`, `page`, `page_size` (100 au plus) | produits possédés par l'utilisateur, `total`, et par catégorie le nombre de produits différents possédés |
| | `GetOwnedQuantity` | `product_id` | nombre d'exemplaires achetés et ajoutés à la main |
| | `SetAddedQuantity` | `product_id`, `name`, `image_url`, `category`, `quantity` (0 à 999) | rien. Remplace les exemplaires ajoutés à la main |
| `analytics` | `GetSalesStats` | rien | nombre de commandes créées, confirmées et annulées, chiffre d'affaires, 10 produits les plus vendus |
| | `GetRecommendations` | `product_id` | 4 `product_id` au plus, les plus souvent achetés avec lui |
| `auction` | `CreateAuction` | `product_id`, `start_cents`, `ends_at` (dans le futur, 30 jours au plus) | l'enchère. Le produit passe en `auction` dans `catalog`. `FAILED_PRECONDITION` s'il a déjà une enchère ouverte |
| | `GetAuction` | `id` | l'enchère et ses 10 meilleures offres, sans dire de qui elles viennent, sauf les siennes |
| | `ListAuctions` | `product_id` (facultatif), `page`, `page_size` (100 au plus) | les enchères, ouvertes d'abord, et `total`. Avec `product_id`, la fiche d'une carte trouve son enchère |
| | `PlaceBid` | `auction_id`, `amount_cents` | l'enchère. `FAILED_PRECONDITION` si l'offre est trop basse ou si l'enchère est finie |
| `notification` | aucune | il ne fait que consommer RabbitMQ | |

Chaque appel gRPC a un délai maximum de 2 secondes. Il n'y a pas de nouvelle tentative automatique : l'erreur remonte.

## Identité

- La gateway transmet `x-user-id` et `x-user-email` dans les métadonnées gRPC. Les services lui font confiance. C'est sûr parce qu'une NetworkPolicy empêche tout autre accès.
- La gateway lit le jeton Keycloak dans un cookie et vérifie sa signature, son émetteur, son audience et son expiration ([ADR 0014](../adr/0014-connexion-par-la-gateway.md)).
- L'achat, le panier et les commandes demandent d'être connecté, sinon 401. Les routes `/api/admin/*` exigent le rôle `admin`, sinon 403. Les produits et les images sont ouverts à tous. Les enchères aussi, mais la gateway transmet l'identité si la personne est connectée, pour lui montrer ses offres. Offrir demande d'être connecté.
- Si Keycloak ne répond pas, un jeton encore valable suffit, sauf si la gateway vient de démarrer et n'a pas encore ses clés publiques. S'il a expiré, la réponse est un 503 et la session est conservée.

## Routes REST de la gateway

Le navigateur voit une seule origine : `/api/*` va à la gateway, le reste à `web`. En local, Next.js fait cette redirection (`apps/web/proxy.ts`). Il n'y a donc pas de CORS à configurer.

| Route | Appelle | Jalon |
|---|---|---|
| `GET /api/products`, `GET /api/products/:id` | `catalog`, puis `inventory` à partir de M2 | M1 |
| `GET /api/products/by-ids?ids=a,b` : les produits d'un panier, même masqués | `catalog`, puis `inventory` | M3 |
| `GET /api/images/:key` | le bucket Garage ([ADR 0009](../adr/0009-images-servies-par-la-gateway.md)) | M1 |
| `GET /api/auth/login`, `GET /api/auth/callback`, `GET /api/auth/me`, `POST /api/auth/logout` | Keycloak | M3 |
| `POST /api/checkout` (en-tête `Idempotency-Key` obligatoire) | `order`, puis `cart` à partir de M3 pour le vider | M2 |
| `GET /api/orders` | `order` | M2 |
| `GET /api/orders/:id` | `order`, qui vérifie à qui est la commande, puis `payment` | M2 |
| `PUT /api/admin/stock/:productId` | `inventory` | M2 |
| `GET /api/cart`, `PUT /api/cart/items/:productId`, `DELETE /api/cart` | `cart` | M3 |
| `GET /api/search` | `search`, puis `inventory` | M4 |
| `GET /api/collection` : `category`, `page` et `pageSize` comme pour les produits | `collection` | M4 |
| `GET /api/collection/:productId` : exemplaires achetés et ajoutés à la main | `collection` | M7 |
| `PUT /api/collection/:productId` : `{ quantity }` remplace les exemplaires ajoutés à la main, 0 les retire | `catalog`, `collection` | M7 |
| `GET /api/products/:id/recommendations` | `analytics`, `catalog`, puis `inventory` | M4 |
| `GET /api/admin/stats` | `analytics` | M4 |
| `GET /api/auctions`, `GET /api/auctions/:id`, `POST /api/auctions/:id/bids`, `POST /api/admin/auctions` | `auction` | M5 |
| `PUT /api/admin/products/:id/sale-mode` : 409 si la carte a une enchère ouverte | `auction`, puis `catalog` | M5 |

`GET /api/products` accepte `category`, `page` (1 par défaut) et `pageSize` (24 par défaut). Les réponses sont en camelCase, `attributes` y est un objet JSON et `saleMode` vaut `direct`, `auction` ou `hidden`.

`GET /api/search` accepte en plus `q` (le texte), `filter` (répétable, par exemple `filter=rarity:Rare&filter=rarity:Commune`), `sort` (`price_asc`, `price_desc`, `name`, ou rien pour les plus pertinents) et `facets` (les attributs à compter, séparés par des virgules).

Chaque produit a un champ `available` : le nombre d'exemplaires en vente, ou `null` si aucun stock n'a été enregistré. Il vaut aussi `null` quand `inventory` ne répond pas : la boutique reste consultable, sans achat possible.

`POST /api/checkout` reçoit :

```json
{ "lines": [{ "productId": "…", "quantity": 1 }], "paymentMethod": "test_success" }
```

`paymentMethod` vaut `test_success`, `test_declined` ou `test_slow`. La réponse est un 201 avec la commande, encore `PENDING`. Renvoyer la même `Idempotency-Key` renvoie la même commande : après une erreur 503, on réessaie donc avec la même clé.

Une commande contient `id`, `status`, `cancelReason` (vide si elle n'est pas annulée), `paymentMethod`, `totalCents`, `createdAt` (date ISO) et `lines` (`productId`, `name`, `imageUrl`, `unitPriceCents`, `quantity`). `GET /api/orders` accepte `page` et `pageSize` comme les produits, et répond `{ "orders": [], "total": 0 }`. `GET /api/orders/:id` ajoute `payment` (`id`, `status`, `amountCents`, `reason`, `createdAt`), ou `null` tant qu'il n'y a pas de paiement.

`GET /api/cart` répond `{ "items": [{ "productId": "…", "quantity": 2 }] }`, sans nom ni prix : la page les demande à `/api/products/by-ids`, qui répond `{ "products": [] }` sans les produits inconnus. `PUT /api/cart/items/:productId` reçoit `{ "quantity": 2 }`, la nouvelle quantité (0 retire le produit), et répond comme `GET`.

`PUT /api/admin/stock/:productId` reçoit `{ "available": 5 }` et répond `{ "productId": "…", "available": 5, "reserved": 0 }`.

`GET /api/products/:id/recommendations` répond `{ "products": [] }`, avec 4 produits au plus. Ceux qui ne sont plus en vente sont retirés. `GET /api/admin/stats` répond `createdOrders`, `confirmedOrders`, `cancelledOrders`, `revenueCents` et `topProducts` (`productId`, `name`, `quantity`, `revenueCents`).

`GET /api/auctions` accepte `page`, `pageSize` et `productId`, et répond `{ "auctions": [], "total": 0 }`. Une enchère contient `id`, `productId`, `name`, `imageUrl`, `category`, `status` (`OPEN` ou `CLOSED`), `startCents`, `bestCents` (0 sans offre), `isMine` (la meilleure offre est celle de la personne connectée) et `endsAt` (date ISO). `GET /api/auctions/:id` ajoute `bids`, les 10 meilleures offres (`amountCents`, `isMine`, `createdAt`). `POST /api/auctions/:id/bids` reçoit `{ "amountCents": 450 }` et répond un 201 avec l'enchère. Une offre trop basse ou trop tardive est un 409.

`POST /api/admin/auctions` reçoit `{ "productId": "…", "startCents": 100, "durationSeconds": 86400 }` et répond un 201 avec l'enchère. La gateway calcule l'heure de fin : l'horloge du navigateur ne compte pas. `PUT /api/admin/products/:id/sale-mode` reçoit `{ "saleMode": "direct" }`, la seule valeur acceptée, et répond `{ "id": "…", "saleMode": "direct" }`.

Si la connexion d'une personne ne fonctionne plus, les enchères lui sont montrées comme à un visiteur, sans erreur.

Une erreur a toujours la même forme : `{ "error": { "code": "NOT_FOUND", "message": "..." } }`.

| Code gRPC | HTTP |
|---|---|
| `INVALID_ARGUMENT` | 400 |
| `UNAUTHENTICATED` | 401 |
| `PERMISSION_DENIED` | 403 |
| `NOT_FOUND` | 404 |
| `ALREADY_EXISTS`, `FAILED_PRECONDITION` | 409 |
| `UNAVAILABLE`, `DEADLINE_EXCEEDED` | 503 |
| tout le reste | 500 |

Pour les images, une clé absente du bucket donne 404, et toute autre erreur du bucket 500.

Le détail d'une erreur 500 ou 503 reste dans les logs de la gateway : il peut contenir une adresse interne.

## Dépôt

```
apps/web/            boutique Next.js
services/<nom>/      un dossier par service, plus outbox-relay
contracts/proto/     contrats gRPC
contracts/gen/       code généré (TypeScript, Go, Python), commité
contracts/events/    un exemple JSON par message
importers/           pokemon-tcg, magic et arcmage, un par catalogue
themes/              nom, couleurs, filtres, badges
packages/            nest-kit et go-kit pour les services, importer-kit pour les importeurs
deploy/              chart Helm et fichiers de configuration de l'infrastructure
tests/e2e/           scénario complet de commande
tests/load/          tests de charge, à lancer à la main
docs/                specs, ADR, maquette, bilan
```
