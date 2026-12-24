# inventory

Le stock de la boutique : ce qui peut encore être acheté (`available`) et ce qui est mis de côté pour une commande (`reserved`). Les produits eux-mêmes sont dans `catalog`.

## Opérations gRPC

Contrat : [inventory.proto](../../contracts/proto/kshop/inventory/v1/inventory.proto).

| Opération | Effet |
|---|---|
| `GetStock` | le stock de 100 produits au plus. Un produit sans stock enregistré est absent de la réponse |
| `SetStock` | remplace `available`, crée la ligne si besoin et ne touche pas `reserved` |

Une requête mal formée donne `INVALID_ARGUMENT`. Le service ne vérifie pas que le produit existe dans `catalog`. Les messages RabbitMQ arrivent avec la tâche 2.4.

## Fichiers

| Fichier | Rôle |
|---|---|
| `main.go` | démarrage, migrations, `/healthz` |
| `grpc.go` | vérifie et traduit les messages gRPC |
| `store.go` | tout le SQL |
| `migrations/` | table `stock` |

Ce qui est commun aux services Go est dans `packages/go-kit/service.go` : logs, délai de 2 secondes par appel, arrêt propre.

## Variables

| Variable | Rôle |
|---|---|
| `INVENTORY_DATABASE_URL` | connexion PostgreSQL |

## Lancer

PostgreSQL doit tourner (voir le [README](../../README.md) de la racine). Depuis la racine :

```sh
set -a; source .env; set +a              # charge les variables dans ce terminal
go run ./services/inventory migrate      # applique les migrations
go run ./services/inventory              # gRPC sur 50053, /healthz sur 9053
go test ./services/inventory             # demande Docker
```

Si l'erreur `password authentication failed for user "inventory"` apparaît, la base locale date d'avant ce service. Cette commande la crée sans toucher aux autres :

```sh
docker compose exec -T postgres bash -s inventory < deploy/local/postgres-init.sh
```

Fixer puis lire un stock :

```sh
grpcurl -plaintext -import-path contracts/proto -proto kshop/inventory/v1/inventory.proto \
  -d '{"product_id":"11111111-1111-4111-8111-111111111111","available":3}' \
  localhost:50053 kshop.inventory.v1.InventoryService/SetStock

grpcurl -plaintext -import-path contracts/proto -proto kshop/inventory/v1/inventory.proto \
  -d '{"product_ids":["11111111-1111-4111-8111-111111111111"]}' \
  localhost:50053 kshop.inventory.v1.InventoryService/GetStock
```
