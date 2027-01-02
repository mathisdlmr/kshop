# kshop

Boutique de cartes à collectionner en microservices, construite pour apprendre le back-end et le system design avec un profil infra. Il n'y a ni vrai paiement, ni mise en production publique.

Le dossier de conception est dans [docs/](docs/README.md), et l'avancement dans la [roadmap](docs/specs/08-roadmap.md).

## Démarrer

Il faut Docker, Node.js 22.18 ou plus récent et pnpm. `grpcurl` sert à appeler les services à la main.

```sh
cp .env.example .env
pnpm install
docker compose up -d --wait       # PostgreSQL sur 5433, Garage (S3) sur 3910, RabbitMQ sur 5672, Redis sur 6380, Kafka sur 9092, Meilisearch sur 7700, Mailpit sur 8026, Keycloak sur 8081
./deploy/local/garage-init.sh     # une fois, après le premier démarrage
./deploy/local/kafka-topics.sh    # une fois aussi
```

Chaque service se lance d'après son README, par exemple [catalog](services/catalog/README.md). Pour voir la boutique sur http://localhost:4000, lancer dans quatre terminaux `catalog`, [inventory](services/inventory/README.md), la [gateway](services/gateway/README.md) et [web](apps/web/README.md), puis la remplir avec l'[importeur](importers/pokemon-tcg/README.md). Pour acheter une carte, il faut aussi `order`, `payment` et les relais : lancer plutôt toute la boutique en conteneurs.

## Lancer toute la boutique en conteneurs

Pour une boutique avec un autre jeu, à côté de celle-ci, voir [importers/magic](importers/magic/README.md) ou [importers/arcmage](importers/arcmage/README.md), un jeu libre.

Mêmes images et mêmes restrictions que sur le cluster (utilisateur non root, disque en lecture seule). Arrêter d'abord les services lancés à la main, car les ports sont les mêmes.

```sh
docker compose --profile shop up -d --wait --build   # http://localhost:4000
docker compose run --rm --build importer             # remplit la boutique
./scripts/smoke-test.sh                              # vérifie la page et le bucket
docker compose --profile shop stop catalog catalog-relay order order-relay inventory inventory-relay payment payment-relay cart search collection analytics notification auction auction-relay gateway web lgtm
```

Les emails de la boutique n'arrivent nulle part : Mailpit les garde et les affiche sur http://localhost:8026.

L'interface de RabbitMQ est sur http://localhost:15672 (utilisateur et mot de passe `kshop`).

Pour voir ce que contient un topic Kafka, depuis le début (Ctrl+C pour quitter) :

```sh
docker compose exec kafka /opt/kafka/bin/kafka-console-consumer.sh --bootstrap-server localhost:9092 --topic orders.events --from-beginning
```

Keycloak gère les comptes. Deux comptes d'essai existent dès le démarrage :

| Compte | Mot de passe | Rôle |
|---|---|---|
| `customer@example.com` | `customer` | aucun |
| `admin@example.com` | `admin` | `admin` : peut modifier le stock et voir les ventes |

Pour vérifier un compte, se connecter sur http://localhost:8081/realms/kshop/account. L'administration est sur http://localhost:8081 (utilisateur et mot de passe `kshop`). Les réglages viennent de `deploy/chart/keycloak/realm.json`, le même fichier que sur le cluster, et les deux comptes de `deploy/local/keycloak-users.json`. Ils sont lus à la création du conteneur : après une modification, lancer `docker compose up -d --wait --force-recreate keycloak`. Les comptes créés à la main sont effacés avec le conteneur, donc aussi par `docker compose down`.

Grafana est sur http://localhost:4003. Pour suivre une commande : menu « Explore », source « Tempo », onglet « TraceQL », puis cette recherche, avec l'identifiant de la commande :

```
{ span.order.id = "01a2a85f-df66-774b-a21b-383f5b604442" }
```

Le tableau de bord est dans « Dashboards », dossier `kshop` : commandes en attente, annulations, taille des files, retard des lecteurs Kafka. Les alertes sont dans « Alerting », « Alert rules ».

`docker compose --profile shop down -v` arrête tout et efface les données locales.

## Contrats

Les contrats gRPC sont dans `contracts/proto`. Après une modification, `pnpm generate` met à jour `contracts/gen`, qui est commité. Il faut Go 1.27 ou plus récent ; ses générateurs sont déclarés dans `go.mod` et se téléchargent seuls.

`contracts/events` contient un exemple de chaque message RabbitMQ. Les tests des services s'appuient dessus.

Après une modification de `packages/nest-kit`, y compris par `git pull`, lancer `pnpm --filter @kshop/nest-kit build`. Sinon les services gardent l'ancienne version, sans erreur. De même pour `packages/importer-kit` et les importeurs.

## Déployer

Le chart Helm et ses réglages sont décrits dans [deploy/chart](deploy/chart/README.md).

## Vérifier

```sh
pnpm lint && pnpm typecheck && pnpm test
go vet ./... && go test ./...    # démarre de vrais RabbitMQ, PostgreSQL, Kafka et Meilisearch dans Docker
./scripts/check-simplicity.sh     # taille des services, README, isolation du thème
```

Le scénario complet passe des commandes dans la boutique en conteneurs, qui doit donc être lancée :

```sh
docker compose --profile shop up -d --wait --build
pnpm test:e2e                     # inscription, achat, enchère, puis recherche, collection et ventes
```

Le test ajoute deux cartes fictives et un compte, puis efface à la fin ses cartes, son enchère, ses commandes, leurs emails et son compte. Leurs événements restent dans Kafka. Il vide aussi le panier de `customer@example.com`. S'il est interrompu ou s'il échoue, il peut en rester. Ne pas acheter de carte pendant qu'il tourne : il compare aussi le contenu des files RabbitMQ avant et après.

Les [tests de charge](tests/load/README.md) se lancent à la main, sur une boutique jetable.
