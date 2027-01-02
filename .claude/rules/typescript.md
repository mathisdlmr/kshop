---
paths:
  - "apps/**"
  - "services/**/*.ts"
  - "packages/nest-kit/**"
  - "packages/importer-kit/**"
  - "importers/**"
  - "tests/**"
---

# TypeScript

- Fichiers d'un service NestJS : `main.ts`, `<nom>.controller.ts` (gRPC), `<nom>.consumer.ts` (RabbitMQ), `<nom>.service.ts` (logique), `<nom>.module.ts` (assemblage, connexion à la base). Pas d'autre couche.
- Contrôleur et consommateur ne font que traduire l'entrée et appeler le service. Prisma n'est appelé que dans le service.
- Pour un changement de statut : `updateMany` avec le statut attendu dans le `where`, puis vérifier `count`.
- `strict`, pas de `any`. Types gRPC importés de `contracts/gen`.
- Pas d'interface à une seule implémentation, pas de classe de base, pas d'option de configuration sans utilisation.
- `web` n'appelle que `/api/*` et ne connaît aucune clé d'`attributes` en dur : elles viennent du thème, badge compris.
- Pages, badges, quantités et statuts de `web` : `docs/specs/09-interface.md`.
