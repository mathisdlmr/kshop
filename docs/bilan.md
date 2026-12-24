# Bilan

Complété à la fin de chaque jalon. Les lignes « À écrire » sont pour la personne qui apprend : une ou deux phrases suffisent.

## M1 : catalogue (2026-12-24)

Les 576 cartes de trois extensions s'affichent dans la boutique déployée sur le cluster.

### Techniques

| Technique | Où la lire | À quoi elle sert ici |
|---|---|---|
| gRPC et protobuf | `contracts/proto`, `services/catalog/src/catalog.controller.ts` | appeler `catalog` avec un contrat vérifié ([ADR 0012](adr/0012-grpc-entre-services.md)) |
| Passerelle d'API | `services/gateway/src` | une seule entrée pour le navigateur, qui traduit gRPC en REST |
| Migrations | `services/catalog/prisma/migrations` | faire évoluer les tables avec du SQL relu et versionné |
| Stockage S3 | `services/gateway/src/images.controller.ts` | garder les images hors de la base ([ADR 0009](adr/0009-images-servies-par-la-gateway.md)) |
| Rendu côté serveur | `apps/web/app/page.tsx` | envoyer des pages déjà écrites |
| Images Docker en étapes | `Dockerfile` | construire avec tous les outils, publier sans eux |
| Opérateur Kubernetes | `deploy/chart/templates/database.yaml` | décrire une base et laisser CloudNativePG la créer et la sauvegarder |

Ce qui a surpris pendant la construction :

- Un conteneur dont Node.js est le premier processus peut ignorer la demande d'arrêt. `catalog` et `gateway` étaient tués après 10 secondes, alors qu'ils s'arrêtaient bien hors conteneur.
- Pour Cilium, une liste d'appelants vide veut dire « tout le monde ». Un service sans client déclaré aurait été ouvert à tout le cluster.

À écrire : la technique qui t'a le plus surpris, et pourquoi.

### Mécanismes

| Mécanisme | Où le lire | À quoi il sert ici |
|---|---|---|
| Écriture idempotente | `UpsertProduct` dans `services/catalog/src/catalog.service.ts` | relancer l'import sans créer de doublon : le `sku` identifie la carte |
| Délai maximum | `packages/nest-kit/src/grpc.ts` | un service lent donne une erreur au bout de 2 secondes, au lieu de tout bloquer |
| Traduction des erreurs | `services/gateway/src/error.filter.ts` | un message clair pour le client, les détails dans les logs seulement |
| Arrêt sans perte | `services/*/src/main.ts`, `preStop` dans `deploy/chart/templates/services.yaml` | redéployer sans couper une requête : 4 872 envoyées pendant un redéploiement dans un cluster d'essai, aucune perdue |
| Une base par service | `deploy/chart/templates/database.yaml` | empêcher un service de lire les tables d'un autre |
| Moindre privilège | `deploy/chart/templates/secrets.yaml`, `network-policy.yaml` | une clé S3 par usage, et seulement les appels prévus sur le réseau |

À écrire : le mécanisme que tu saurais expliquer à quelqu'un d'autre, et celui qui reste flou.

### Ce qu'il reste à voir

- Mise en cache et invalidation : chaque page interroge PostgreSQL. Les images sont gardées 30 jours par le navigateur, donc une image corrigée peut rester ancienne chez un visiteur.
- Pagination par curseur : `ListProducts` compte et saute des lignes. C'est assez pour quelques centaines de cartes, à mesurer avec 20 000.
- Répartition de charge en gRPC : voir la fin de l'ADR 0012.
- Traces : pour suivre une requête à travers trois services, il faut encore comparer les logs à la main. C'est prévu en M2.
- Pour plus tard : réplication et partitionnement, limitation de débit, disjoncteurs, verrous distribués, consensus, multi-région, event sourcing et CQRS.

À écrire : ce que tu as envie de comprendre en premier.
