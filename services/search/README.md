# search

La recherche de la boutique : par mots, même mal orthographiés, avec des filtres et un tri. Les produits viennent de `catalog` par Kafka. Le service n'a pas de base PostgreSQL : son index est dans Meilisearch, et peut être effacé puis reconstruit.

## Opération gRPC

Contrat : [search.proto](../../contracts/proto/kshop/search/v1/search.proto).

`SearchProducts` renvoie une page de produits visibles, le total, et le nombre de produits pour chaque valeur des attributs demandés (`facet_keys`). Sans texte ni tri, l'ordre est celui de `catalog` : par catégorie, puis par `sku`.

Une requête mal formée donne `INVALID_ARGUMENT`. Un attribut inconnu n'est pas une erreur : aucun produit ne correspond.

## Événement Kafka

Le service lit `product.upserted` dans le topic `catalog.events`, depuis le début, avec le groupe `search`. Un produit masqué (`hidden`) est retiré de l'index, les autres y sont ajoutés ou remplacés.

Meilisearch accepte une écriture, puis l'applique un peu plus tard. Le service attend qu'elle soit appliquée avant de passer au message suivant ([ADR 0015](../../docs/adr/0015-lecteurs-kafka.md)). Il traite ainsi une vingtaine de produits par seconde : 30 secondes pour l'import par défaut, environ 20 minutes pour toutes les éditions.

## Fichiers

| Fichier | Rôle |
|---|---|
| `main.go` | démarrage, `/healthz` |
| `grpc.go` | vérifie et traduit les messages gRPC |
| `consumer.go` | traite les événements Kafka |
| `store.go` | tous les appels à Meilisearch |

La lecture de Kafka, commune aux services Go, est dans `packages/go-kit/kafka.go`.

## Variables

| Variable | Rôle |
|---|---|
| `KAFKA_BROKER` | adresse de Kafka |
| `MEILISEARCH_URL`, `MEILISEARCH_KEY` | adresse et clé de Meilisearch |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | où envoyer les traces ; facultative, rien n'est envoyé sans elle |

## Lancer

Kafka, ses topics (`deploy/local/kafka-topics.sh`) et Meilisearch doivent être prêts (voir le [README](../../README.md) de la racine). Depuis la racine :

```sh
set -a; source .env; set +a     # charge les variables dans ce terminal
go run ./services/search        # gRPC sur 50056, /healthz sur 9056
go test ./services/search       # demande Docker
```

Chercher, avec une faute de frappe :

```sh
grpcurl -plaintext -import-path contracts/proto -proto kshop/search/v1/search.proto \
  -d '{"text":"florizare","page":1,"page_size":5}' \
  localhost:50056 kshop.search.v1.SearchService/SearchProducts
```

## Reconstruire l'index

Kafka refuse de déplacer un groupe tant que son lecteur tourne, donc on arrête `search` d'abord. Avec la boutique en conteneurs :

```sh
docker compose --profile shop stop search
curl -X DELETE -H 'Authorization: Bearer kshop-local-key' http://localhost:7700/indexes/products
docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
  --group search --topic catalog.events --reset-offsets --to-earliest --execute
docker compose --profile shop start search
```
