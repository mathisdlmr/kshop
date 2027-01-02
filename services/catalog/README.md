# catalog

Le catalogue de la boutique : noms, prix, images, catégories et mode de vente. Le stock appartient à `inventory`.

## Opérations gRPC

Contrat : [catalog.proto](../../contracts/proto/kshop/catalog/v1/catalog.proto).

| Opération | Effet |
|---|---|
| `GetProduct` | un produit, même masqué, ou `NOT_FOUND` |
| `GetProducts` | les produits trouvés parmi 100 `id` au plus |
| `ListProducts` | une page de produits visibles, le total et les catégories |
| `UpsertProduct` | crée le produit, ou met à jour celui qui a le même `sku` |
| `SetSaleMode` | vente directe, enchères ou masqué, sans toucher au reste |
| `SetCategoryLogo` | donne son logo à une catégorie, ou le remplace |

Une requête mal formée donne `INVALID_ARGUMENT`. Le service ne reçoit aucun message.

## Événement Kafka

Chaque `UpsertProduct` ou `SetSaleMode` annonce le produit entier, `product.upserted`, dans le topic `catalog.events`, même si rien n'a changé. Relancer l'importeur republie donc tout le catalogue. L'événement est écrit dans la table `outbox` avec le produit, puis publié par [outbox-relay](../outbox-relay/README.md). La clé est l'identifiant du produit : Kafka garde au moins le dernier message de chacun.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/main.ts` | démarrage, `/healthz` |
| `src/catalog.module.ts` | connexion à la base |
| `src/catalog.controller.ts` | traduit les messages gRPC |
| `src/catalog.service.ts` | validation et requêtes |
| `prisma/` | tables `products`, `categories` et `outbox`, et leurs migrations |

## Variables

| Variable | Rôle |
|---|---|
| `CATALOG_DATABASE_URL` | connexion PostgreSQL |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | où envoyer les traces ; facultative, rien n'est envoyé sans elle |

## Lancer

PostgreSQL doit tourner (voir le [README](../../README.md) de la racine).

```sh
pnpm --filter @kshop/catalog migrate   # applique les migrations
pnpm --filter @kshop/catalog start     # gRPC sur 50051, /healthz sur 9051
pnpm --filter @kshop/catalog test      # demande Docker
```

Créer un produit, depuis la racine du dépôt :

```sh
grpcurl -plaintext -import-path contracts/proto -proto kshop/catalog/v1/catalog.proto \
  -d '{"sku":"demo-1","name":"Démo","price_cents":250,"image_url":"/api/images/demo-1.webp","category":"Démo"}' \
  localhost:50051 kshop.catalog.v1.CatalogService/UpsertProduct
```
