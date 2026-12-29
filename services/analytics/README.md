# analytics

Les chiffres de vente et les cartes souvent achetées ensemble, d'après les commandes. Le service les apprend par Kafka et n'appelle aucun autre service. C'est le seul service en Python.

## Opérations gRPC

Contrat : [analytics.proto](../../contracts/proto/kshop/analytics/v1/analytics.proto).

| Opération | Réponse |
|---|---|
| `GetSalesStats` | nombre de commandes créées, confirmées et annulées, chiffre d'affaires, 10 produits les plus vendus |
| `GetRecommendations` | 4 produits au plus, les plus souvent achetés dans la même commande que celui demandé |

Un `product_id` qui n'est pas un UUID donne `INVALID_ARGUMENT`. Un produit recommandé peut avoir été retiré de la vente : c'est à l'appelant de vérifier auprès de `catalog`.

## Événements Kafka

Le service lit le topic `orders.events` depuis le début, avec le groupe `analytics`.

| Événement | Effet |
|---|---|
| `order.created` | ajoute la commande |
| `order.confirmed` | la commande devient une vente, avec ses produits |
| `order.cancelled` | la commande est comptée comme annulée |

Kafka peut donner deux fois le même événement. La table `processed_messages` évite de le compter deux fois. Une commande créée avant l'arrivée de Kafka n'a pas d'`order.created` : elle n'est pas comptée, et un `WARN` le dit.

## Fichiers

| Fichier | Rôle |
|---|---|
| `main.py` | démarrage, migrations, arrêt |
| `grpc_server.py` | vérifie et traduit les messages gRPC |
| `consumer.py` | traite les événements |
| `store.py` | tout le SQL |
| `reader.py` | lit Kafka : réessais, position, messages illisibles |
| `observability.py` | logs, traces, `/healthz` et `/metrics` |
| `migrations/` | tables `orders`, `sales` et `processed_messages` |

## Variables

| Variable | Rôle |
|---|---|
| `ANALYTICS_DATABASE_URL` | connexion PostgreSQL |
| `KAFKA_BROKER` | adresse de Kafka |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | où envoyer les traces ; facultative, rien n'est envoyé sans elle |

## Lancer

PostgreSQL, Kafka et ses topics (`deploy/local/kafka-topics.sh`) doivent être prêts (voir le [README](../../README.md) de la racine). Si la base locale date d'avant ce service, la créer d'abord, sans toucher aux autres :

```sh
docker compose exec -T postgres bash -s analytics < deploy/local/postgres-init.sh
```

Il faut Python 3.15. Depuis la racine :

```sh
python3 -m venv services/analytics/.venv     # une fois : les bibliothèques restent dans ce dossier
services/analytics/.venv/bin/pip install -r services/analytics/requirements-dev.txt

set -a; source .env; set +a                  # charge les variables dans ce terminal
cd services/analytics
export PYTHONPATH=../../contracts/gen/python # le code généré depuis le contrat
.venv/bin/python main.py migrate             # applique les migrations
.venv/bin/python main.py                     # gRPC sur 50058, /healthz sur 9058
.venv/bin/pytest                             # demande Docker
.venv/bin/ruff check . && .venv/bin/ruff format .
```

Lire les chiffres, depuis la racine :

```sh
grpcurl -plaintext -import-path contracts/proto -proto kshop/analytics/v1/analytics.proto \
  localhost:50058 kshop.analytics.v1.AnalyticsService/GetSalesStats
```

## Tout reconstruire

Kafka garde toutes les commandes, donc les tables peuvent être vidées puis remplies à nouveau. Il faut vider `processed_messages` avec les autres, sinon tout serait ignoré. Avec la boutique en conteneurs :

```sh
docker compose --profile shop stop analytics
docker compose exec postgres psql -U analytics -c 'TRUNCATE orders, sales, processed_messages'
docker compose exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
  --group analytics --topic orders.events --reset-offsets --to-earliest --execute
docker compose --profile shop start analytics
```
