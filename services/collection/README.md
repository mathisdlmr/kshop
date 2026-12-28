# collection

Les cartes que chaque personne possède, d'après ses commandes confirmées. Le service les apprend par Kafka et n'appelle aucun autre service.

## Opération gRPC

Contrat : [collection.proto](../../contracts/proto/kshop/collection/v1/collection.proto).

`GetCollection` renvoie une page des produits de la personne, leur nombre, et pour chaque extension le nombre de produits différents qu'elle possède. L'identifiant de la personne vient de la métadonnée `x-user-id`, écrite par la gateway : sans elle, l'appel échoue avec `UNAUTHENTICATED`. Une requête mal formée donne `INVALID_ARGUMENT`.

## Événements Kafka

Le service lit le topic `orders.events` depuis le début, avec le groupe `collection`.

| Événement | Effet |
|---|---|
| `order.confirmed` | ajoute les produits et leurs quantités |
| `order.created`, `order.cancelled` | aucun, ils sont pour `analytics` |

Kafka peut donner deux fois le même événement. La table `processed_messages` évite de le compter deux fois.

## Fichiers

| Fichier | Rôle |
|---|---|
| `main.go` | démarrage, migrations, `/healthz` |
| `grpc.go` | vérifie et traduit les messages gRPC |
| `consumer.go` | traite les événements Kafka |
| `store.go` | tout le SQL |
| `migrations/` | tables `owned_products` et `processed_messages` |

La lecture de Kafka, commune aux services Go, est dans `packages/go-kit/kafka.go`.

## Variables

| Variable | Rôle |
|---|---|
| `COLLECTION_DATABASE_URL` | connexion PostgreSQL |
| `KAFKA_BROKER` | adresse de Kafka |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | où envoyer les traces ; facultative, rien n'est envoyé sans elle |

## Lancer

PostgreSQL, Kafka et ses topics (`deploy/local/kafka-topics.sh`) doivent être prêts (voir le [README](../../README.md) de la racine). Si la base locale date d'avant ce service, la créer d'abord, sans toucher aux autres :

```sh
docker compose exec -T postgres bash -s collection < deploy/local/postgres-init.sh
```

Depuis la racine :

```sh
set -a; source .env; set +a              # charge les variables dans ce terminal
go run ./services/collection migrate     # applique les migrations
go run ./services/collection             # gRPC sur 50057, /healthz sur 9057
go test ./services/collection            # demande Docker
```

Lire la collection d'une personne, avec son identifiant Keycloak :

```sh
grpcurl -plaintext -import-path contracts/proto -proto kshop/collection/v1/collection.proto \
  -H 'x-user-id: 5f0c7a52-3c1d-4b8e-9a67-1d2e3f4a5b6c' -d '{"page":1,"page_size":10}' \
  localhost:50057 kshop.collection.v1.CollectionService/GetCollection
```

## Tout reconstruire

Kafka garde toutes les commandes, donc les tables peuvent être vidées puis remplies à nouveau. Il faut vider les deux ensemble : avec `processed_messages` encore pleine, tout serait ignoré. Avec la boutique en conteneurs :

```sh
docker compose --profile shop stop collection
docker compose exec postgres psql -U collection -c 'TRUNCATE owned_products, processed_messages'
docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
  --group collection --topic orders.events --reset-offsets --to-earliest --execute
docker compose --profile shop start collection
```
