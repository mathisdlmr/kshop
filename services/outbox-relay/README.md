# outbox-relay

Envoie à RabbitMQ les messages qu'un service a écrits dans sa table `outbox`. Il y a un relais par base, tous avec la même image. Pourquoi passer par une table : [ADR 0004](../../docs/adr/0004-outbox-et-idempotence.md).

## Déroulé

Toutes les 500 ms, le relais lit jusqu'à 100 messages non envoyés. Il publie chacun, attend la réponse de RabbitMQ, puis remplit `sent_at`.

| Situation | Ce qui se passe |
|---|---|
| Une file a reçu le message | `sent_at` est rempli |
| Aucune file ne veut ce message, ou RabbitMQ le refuse | il reste dans l'outbox, les suivants partent avec jusqu'à 5 s de retard, nouvel essai après 5 s |
| RabbitMQ ou la base ne répond plus | nouvelle connexion après 5 s |
| Le relais s'arrête juste après l'envoi | le message part une seconde fois, et son consommateur l'ignore |

Le relais n'a pas d'opération gRPC et ne lit que la table `outbox`. Les règles sont dans la [spec 02](../../docs/specs/02-messages.md#outbox).

## Fichiers

| Fichier | Rôle |
|---|---|
| `main.go` | démarrage, `/healthz` |
| `relay.go` | la boucle et la publication |
| `store.go` | tout le SQL |

## Variables

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | la base du service dont on lit l'outbox |
| `RABBITMQ_URL` | connexion RabbitMQ |
| `HEALTH_PORT` | port de `/healthz` : 9061 pour `order`, 9062 pour `inventory`, 9063 pour `payment` |

## Lancer

PostgreSQL et RabbitMQ doivent tourner (voir le [README](../../README.md) de la racine), et les migrations du service doivent être appliquées. Depuis la racine, pour le relais d'`inventory` :

```sh
set -a; source .env; set +a              # charge les variables dans ce terminal
DATABASE_URL=$INVENTORY_DATABASE_URL HEALTH_PORT=9062 go run ./services/outbox-relay
go test ./services/outbox-relay          # demande Docker
```

Voir ce qui attend encore :

```sh
docker compose exec postgres psql -U inventory -d inventory \
  -c 'SELECT routing_key, created_at FROM outbox WHERE sent_at IS NULL ORDER BY seq'
```
