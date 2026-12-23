# kshop

Boutique de cartes à collectionner en microservices, construite pour apprendre le back-end et le system design avec un profil infra. Il n'y a ni vrai paiement, ni mise en production publique.

Le dossier de conception est dans [docs/](docs/README.md), et l'avancement dans la [roadmap](docs/specs/08-roadmap.md).

## Démarrer

Il faut Docker, Node.js 22.18 ou plus récent et pnpm. `grpcurl` servira à partir de la tâche 1.3.

```sh
cp .env.example .env
pnpm install
docker compose up -d --wait       # PostgreSQL sur 5433, Garage (S3) sur 3910
./deploy/local/garage-init.sh     # une fois, après le premier démarrage
```

`docker compose down -v` efface les données locales.

## Contrats

Les contrats gRPC sont dans `contracts/proto`. Après une modification, `pnpm generate` met à jour `contracts/gen`, qui est commité.

## Vérifier

```sh
pnpm lint && pnpm typecheck && pnpm test
./scripts/check-simplicity.sh     # taille des services, README, isolation du thème
```
