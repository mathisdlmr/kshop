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

Une commande peut aussi venir d'une enchère : `auction` envoie `order.create`, et `order` crée une commande `PENDING` pour la personne gagnante, au prix de l'enchère. La suite est la même.

`order` demande, `inventory` et `payment` répondent. Chaque réponse fait avancer la commande :

| Message reçu | Statut attendu | Nouveau statut | Message envoyé |
|---|---|---|---|
| aucun, ou `order.create` : c'est la création | | `PENDING` | `inventory.reserve` |
| `inventory.reserved` | `PENDING` | `RESERVED` | `payment.charge` |
| `inventory.rejected` | `PENDING` | `CANCELLED` (`out_of_stock`) | |
| `payment.succeeded` | `RESERVED` | `CONFIRMED` | `inventory.confirm`, `notification.send` |
| `payment.failed` | `RESERVED` | `CANCELLED` (`payment_declined`) | `inventory.release` |

Une réponse reçue deux fois, ou qui arrive alors que la commande n'a pas le statut attendu, ne change rien.

Les messages envoyés sont écrits dans la table `outbox`, dans la même transaction que le changement de statut. C'est [outbox-relay](../outbox-relay/README.md) qui les publie. Un message reçu qui échoue est retenté, puis envoyé dans la file `order.dlq` ([spec 02](../../docs/specs/02-messages.md#traiter-un-message)).

## Événements Kafka

`order` annonce aussi ce qui arrive à chaque commande, dans le topic `orders.events` : `order.created`, puis `order.confirmed` ou `order.cancelled`. Il ne sait pas qui les lit. Ils passent par la même `outbox`, avec un `topic` et l'identifiant de la commande comme clé ([spec 02](../../docs/specs/02-messages.md#topics-kafka-m4)). L'email n'y figure pas, car Kafka n'efface rien.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/main.ts` | démarrage, `/healthz`, `/metrics` |
| `src/order.module.ts` | connexion à la base et à `catalog` |
| `src/order.controller.ts` | traduit les messages gRPC |
| `src/order.consumer.ts` | reçoit les réponses d'`inventory` et de `payment`, et les enchères gagnées |
| `src/order.service.ts` | création (`createOrder`, `createAuctionOrder`), suite du parcours (`handleAnswer`) et requêtes |
| `src/metrics.ts` | mesures : commandes en attente, commandes annulées |
| `prisma/` | tables `orders`, `order_lines`, `outbox` et `processed_messages`, et leurs migrations |

## Variables

| Variable | Rôle |
|---|---|
| `ORDER_DATABASE_URL` | connexion PostgreSQL |
| `CATALOG_GRPC_URL` | adresse gRPC de `catalog` |
| `RABBITMQ_URL` | connexion à RabbitMQ |
| `RETRY_MIN_MS`, `RETRY_MAX_MS` | attente avant de retenter un message : la première, et le maximum |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | où envoyer les traces ; facultative, rien n'est envoyé sans elle |

## Lancer

PostgreSQL et RabbitMQ doivent tourner (voir le [README](../../README.md) de la racine), ainsi que [catalog](../catalog/README.md). Si le `.env` date d'avant ce service, y recopier les nouvelles lignes de `.env.example`. Si la base locale date d'avant, la créer :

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
  -H 'x-user-id: someone' -H 'x-user-email: someone@example.com' \
  -d '{"idempotency_key":"essai-1","payment_method":"PAYMENT_METHOD_TEST_SUCCESS","lines":[{"product_id":"11111111-1111-4111-8111-111111111111","quantity":1}]}' \
  localhost:50052 kshop.order.v1.OrderService/CreateOrder
```

Relancer la même commande renvoie la même commande. Changer `idempotency_key` en crée une autre.

Seul, `order` laisse la commande `PENDING`. Pour la voir passer à `CONFIRMED`, arrêter les services lancés à la main, `catalog` compris, puis tout lancer dans Docker :

```sh
docker compose --profile shop up -d --build order order-relay inventory inventory-relay payment payment-relay
```

Relancer le même `grpcurl` quelques secondes plus tard montre le nouveau statut. Sans stock enregistré pour ce produit, la commande finit `CANCELLED` ([inventory](../inventory/README.md) explique `SetStock`). `PAYMENT_METHOD_TEST_DECLINED` simule un paiement refusé, `PAYMENT_METHOD_TEST_SLOW` un paiement de 10 secondes.
