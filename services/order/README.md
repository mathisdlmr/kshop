# order

Les commandes de la boutique. Le service enregistre une commande, puis la conduit jusqu'à `CONFIRMED` ou `CANCELLED`. Le parcours complet est dans la [spec 03](../../docs/specs/03-commande.md).

## Opérations gRPC

Contrat : [order.proto](../../contracts/proto/kshop/order/v1/order.proto). Chaque appel porte l'utilisateur dans les métadonnées `x-user-id` et `x-user-email`.

| Opération | Effet |
|---|---|
| `CreateOrder` | copie les prix de `catalog`, enregistre une commande `PENDING` et répond aussitôt |
| `GetOrder` | une commande de l'utilisateur, ou `NOT_FOUND` |
| `ListOrders` | ses commandes, la plus récente d'abord, et leur nombre |

Deux appels avec la même `idempotency_key` donnent la même commande : un double clic n'achète pas deux fois. Le second appel ne regarde pas les produits demandés.

## Messages RabbitMQ

| Message envoyé | Quand |
|---|---|
| `inventory.reserve` | à la création de la commande |

Il est écrit dans la table `outbox`, dans la même transaction que la commande. C'est [outbox-relay](../outbox-relay/README.md) qui le publie. La suite du parcours arrive avec la tâche 2.8 : d'ici là, une commande reste `PENDING`.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/main.ts` | démarrage, `/healthz` |
| `src/order.module.ts` | connexion à la base et à `catalog` |
| `src/order.controller.ts` | traduit les messages gRPC |
| `src/order.service.ts` | validation, prix et requêtes |
| `prisma/` | tables `orders`, `order_lines` et `outbox`, et leurs migrations |

## Variables

| Variable | Rôle |
|---|---|
| `ORDER_DATABASE_URL` | connexion PostgreSQL |
| `CATALOG_GRPC_URL` | adresse gRPC de `catalog` |

## Lancer

PostgreSQL doit tourner (voir le [README](../../README.md) de la racine), ainsi que [catalog](../catalog/README.md). Si le `.env` date d'avant ce service, y recopier les nouvelles lignes de `.env.example`. Si la base locale date d'avant, la créer :

```sh
docker compose exec -T postgres bash -s order < deploy/local/postgres-init.sh
```

Depuis la racine :

```sh
pnpm install
pnpm --filter @kshop/order migrate   # applique les migrations
pnpm --filter @kshop/order start     # gRPC sur 50052, /healthz sur 9052
pnpm --filter @kshop/order test      # demande Docker
```

Commander une carte, en remplaçant l'identifiant par celui d'un produit de `catalog` :

```sh
grpcurl -plaintext -import-path contracts/proto -proto kshop/order/v1/order.proto \
  -H 'x-user-id: demo' -H 'x-user-email: demo@example.com' \
  -d '{"idempotency_key":"essai-1","payment_method":"PAYMENT_METHOD_TEST_SUCCESS","lines":[{"product_id":"11111111-1111-4111-8111-111111111111","quantity":1}]}' \
  localhost:50052 kshop.order.v1.OrderService/CreateOrder
```

Relancer la même commande renvoie la même commande. Changer `idempotency_key` en crée une autre.
