# payment

Le paiement simulé de la boutique. Aucun argent ne circule : le moyen de paiement choisi décide seul du résultat.

## Messages RabbitMQ

Le service reçoit `payment.charge`, envoyé par `order`, et lui répond :

| `payment_method` | Réponse |
|---|---|
| `test_success` | `payment.succeeded` |
| `test_declined` | `payment.failed`, motif `card_declined` |
| `test_slow` | attend 10 secondes, puis `payment.succeeded` |

La réponse est écrite dans la table `outbox`. C'est [outbox-relay](../outbox-relay/README.md) qui la publie. Une commande n'a qu'un paiement : la base refuse le second, et son message finit en DLQ après 5 reprises.

Un `test_slow` bloque les paiements suivants pendant 10 secondes, car le service traite un message à la fois.

## Opération gRPC

Contrat : [payment.proto](../../contracts/proto/kshop/payment/v1/payment.proto).

| Opération | Effet |
|---|---|
| `GetPayment` | le paiement d'une commande, ou `NOT_FOUND` tant qu'il n'est ni accepté ni refusé |

## Fichiers

| Fichier | Rôle |
|---|---|
| `main.go` | démarrage, migrations, `/healthz` |
| `consumer.go` | décide du résultat et répond |
| `grpc.go` | `GetPayment` |
| `store.go` | tout le SQL |
| `migrations/` | tables `payments`, `outbox` et `processed_messages` |

Ce qui est commun aux services Go est dans `packages/go-kit`.

## Variables

| Variable | Rôle |
|---|---|
| `PAYMENT_DATABASE_URL` | connexion PostgreSQL |
| `RABBITMQ_URL` | connexion RabbitMQ |
| `RETRY_MIN_MS`, `RETRY_MAX_MS` | attente avant de retenter un message : la première, et la plus longue |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | où envoyer les traces ; facultative, rien n'est envoyé sans elle |

## Lancer

PostgreSQL et RabbitMQ doivent tourner (voir le [README](../../README.md) de la racine). Si le `.env` date d'avant ce service, y recopier les nouvelles lignes de `.env.example`. Si la base locale date d'avant, la créer :

```sh
docker compose exec -T postgres bash -s payment < deploy/local/postgres-init.sh
```

Depuis la racine :

```sh
set -a; source .env; set +a              # charge les variables dans ce terminal
go run ./services/payment migrate        # applique les migrations
go run ./services/payment                # gRPC sur 50054, /healthz sur 9054
go test ./services/payment               # demande Docker
```

Changer `RETRY_MIN_MS` ou `RETRY_MAX_MS` demande de supprimer d'abord la file `payment` dans RabbitMQ, sinon le service ne reçoit rien et journalise `PRECONDITION_FAILED`.

Payer une commande à la main : dans l'interface de RabbitMQ (http://localhost:15672), ouvrir l'exchange `kshop`, puis publier [payment.charge.json](../../contracts/events/payment.charge.json) avec la clé de routage `payment.charge`. Ensuite :

```sh
grpcurl -plaintext -import-path contracts/proto -proto kshop/payment/v1/payment.proto \
  -d '{"order_id":"0193f0a2-7c1e-7b52-9d0e-2f6f1f0c9a11"}' \
  localhost:50054 kshop.payment.v1.PaymentService/GetPayment
```

La réponse est dans l'outbox. `sent_at` reste vide tant que la file d'`order` n'existe pas (tâche 2.8) :

```sh
docker compose exec postgres psql -U payment -d payment \
  -c 'SELECT routing_key, payload, sent_at FROM outbox ORDER BY seq'
```

Pour recommencer, changer `id` et `order_id` dans le message.
