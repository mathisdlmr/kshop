# Règles de code

## Simplicité

Une personne qui fait de l'infra doit pouvoir ouvrir n'importe quel service, le lire en entier et expliquer ce qu'il fait. Ces règles sont des critères d'acceptation pour chaque tâche.

1. Une seule arborescence. Tous les services rangent les mêmes choses au même endroit.
2. Petite taille. Viser moins de 500 lignes par service, hors tests et code généré. Au-delà, on retire une fonctionnalité avant d'ajouter une couche. La gateway a droit à 1000 lignes, car elle porte les routes de tous les services et la connexion : un code lisible passe avant le compte de lignes. `order` a droit à 600 lignes, car toute la saga se lit au même endroit.
3. Pas d'architecture savante. Ni CQRS, ni architecture hexagonale, ni classes de base abstraites, ni framework de saga.
4. La saga est un `switch`. Un message arrive, on regarde le statut, on écrit le suivant.
5. SQL visible en Go. Requêtes écrites à la main avec pgx, sans ORM. Prisma côté NestJS.
6. Configuration par variables d'environnement, toutes listées dans le README du service.
7. Peu de code partagé. Une petite bibliothèque par langage pour les logs, les traces, `/healthz`, les options gRPC et la connexion à RabbitMQ. Jamais de logique métier. Les importeurs ont la leur, `importer-kit` : boucle d'import, images, premier stock.
8. Les commentaires expliquent pourquoi, pas ce que fait la ligne.
9. Un README d'une page par service : rôle, opérations gRPC, messages reçus et envoyés, tables, variables, commande de lancement.

`scripts/check-simplicity.sh` (tâche 1.1) vérifie en CI ce qui peut l'être : le nombre de lignes par service, la présence du README, et l'absence du mot « pokemon » dans `services/`, `packages/`, `contracts/` et `apps/`.

## Arborescence d'un service

```
services/inventory/                services/order/
  main.go       démarrage            src/main.ts              démarrage
  grpc.go       entrées gRPC         src/order.controller.ts  entrées gRPC
  consumer.go   entrées RabbitMQ     src/order.consumer.ts    entrées RabbitMQ
                                     src/order.module.ts      assemblage NestJS
  service.go    logique              src/order.service.ts     logique
  store.go      SQL                  prisma/schema.prisma     tables
  migrations/   tables               README.md
  README.md
```

Un fichier inutile n'est pas créé : `catalog` n'a pas de consommateur. `analytics` (Python) suit le modèle Go : `main.py`, `grpc_server.py`, `consumer.py`, `store.py`.

## Langues

Le code, les commentaires, les logs, les branches et les commits sont en anglais. `docs/` et les README sont en français, comme les textes affichés par la boutique.

## TypeScript

- `strict: true`, pas de `any` explicite. ESLint et Prettier configurés une fois à la racine.
- NestJS 12 et Prisma sont publiés en modules ES. Les services le sont aussi.
- Pas de module, de provider ou d'interface tant qu'il n'y a pas deux utilisations réelles.
- Les types des messages gRPC viennent de `contracts/gen`, jamais d'une définition écrite à la main.

## Go

- Bibliothèque standard d'abord : `log/slog`, `net/http`, `testing`.
- Ce que tous les services Go ont en commun (démarrage, délai par appel, arrêt propre, RabbitMQ) est dans `packages/go-kit`. Le programme contient ses migrations : `inventory migrate` les applique.
- Un seul paquet `main` par service, sans dossier `internal/` ni `pkg/`.
- Une erreur est traitée ou renvoyée avec son contexte : `fmt.Errorf("reserve order %s: %w", id, err)`.
- Pas d'interface déclarée uniquement pour simuler un composant dans un test.

## Python

- `analytics` est le seul service Python. Ce que `go-kit` et `nest-kit` donnent aux autres est donc dans son dossier : `reader.py` pour Kafka, `observability.py` pour les logs, les traces et `/healthz`. On en fera une bibliothèque au deuxième service.
- Les bibliothèques sont installées par `pip` dans `services/analytics/.venv`, avec les versions de `requirements.txt`. `requirements-dev.txt` ajoute les outils de test.
- Ruff vérifie et met en forme le code.
- SQL écrit à la main avec psycopg, sans ORM. Du code synchrone, sans `asyncio` : il se lit de haut en bas.
- `pnpm generate` a besoin du `.venv` pour écrire `contracts/gen/python`.

## Versions

Les versions sont épinglées dans les fichiers du dépôt et suivies par Renovate. Celles relevées le 2026-12-23 servent de point de départ :

| Outil | Version | Outil | Version |
|---|---|---|---|
| Node.js | 22 (22.18 au minimum) | RabbitMQ | 4.4 (4.3 au minimum) |
| NestJS | 12.7 | Strimzi | 1.4 (Kafka 4.4) |
| Prisma | 7.10 (voir ci-dessous) | Keycloak | 26.8 |
| Next.js | 16.5 | Meilisearch | 1.60 |
| Go | 1.27 | PostgreSQL | 18 |
| pgx | 5.11 | buf | 1.76 |
| amqplib | 2.4 | amqp091-go | 1.17 |
| franz-go | 1.22 | goose | 3.30 |
| Python | 3.15 | confluent-kafka | 2.16 |

Prisma reste en 7.10. La version 8 remplace le client et les commandes de migration, et son guide de migration ne dit pas comment garder les contraintes `CHECK` écrites à la main. À revoir quand ce sera documenté.

Les mesures en Node.js utilisent `prom-client` 15, que npm signale comme remplacé par `@prometheus-io/client`. Ce remplaçant est encore en 0.16. On y passera à sa version 1.0.

Plusieurs de ces versions majeures sont récentes. Avant d'utiliser une de leurs API, lire la documentation de la version installée plutôt que se fier à sa mémoire.

## Logs et erreurs

- Logs JSON avec `service`, `trace_id` et `order_id` quand il existe.
- `warn` pour un échec attendu ou qui sera retenté, `error` pour un échec définitif. Aucune erreur n'est avalée en silence.
- Jamais d'email, de jeton ni de mot de passe dans les logs.
- Tout appel réseau sortant a un délai maximum explicite.
- Sur `SIGTERM`, un service arrête de consommer, termine le message en cours, puis se ferme.

## Tests

| Niveau | Outil | Ce qu'on vérifie |
|---|---|---|
| Logique d'un service | Vitest, `go test`, pytest | transitions, calculs, refus |
| Intégration | Testcontainers (PostgreSQL, RabbitMQ réels) | SQL, transactions, reprises, DLQ |
| Scénario complet | Vitest dans `tests/e2e/`, contre la boutique lancée avec compose, en local et en CI | inscription, panier, achat et email, enchère, paiement refusé, message en double, recherche, collection et ventes |

- Une logique non triviale arrive avec son test dans la même PR. Il n'y a pas d'objectif de couverture.
- Un bug corrigé arrive avec le test qui le reproduit.
- Aucun test n'appelle TCGdex, PokeAPI, Resend ou le cluster. Les réponses utiles sont enregistrées en fichiers.

## Ports locaux

Ils évitent ceux de khoster (3000, 3001, 5432, 6379, 1025, 8025, 3900), pour que les deux projets tournent ensemble.

| Infrastructure | Port | Service | gRPC ou HTTP | Santé et métriques |
|---|---|---|---|---|
| PostgreSQL | 5433 | web | 4000 | |
| Garage (S3) | 3910 | gateway | 4001 | 9040 |
| RabbitMQ | 5672, interface 15672 | catalog | 50051 | 9051 |
| Grafana | 4003 | order | 50052 | 9052 |
| OTLP | 4317, 4318 | inventory | 50053 | 9053 |
| Redis (M3) | 6380 | payment | 50054 | 9054 |
| Mailpit (M3) | 1026, interface 8026 | cart | 50055 | 9055 |
| Keycloak (M3) | 8081 | search | 50056 | 9056 |
| Kafka (M4) | 9092 | collection | 50057 | 9057 |
| Meilisearch (M4) | 7700 | analytics | 50058 | 9058 |
| | | auction | 50059 | 9059 |
| | | notification | | 9060 |
| | | relais de order, inventory, payment, catalog, auction | | 9061, 9062, 9063, 9064, 9065 |

Chaque service expose `/healthz` et `/metrics` sur son port de santé, sauf `web`.

## Git

- Une tâche de la roadmap = une branche = une PR. Un commit par sujet, au format `type(scope): description`. Les scopes sont listés dans `CLAUDE.md`.
- `main` reste déployable. Rien n'y est poussé directement.
