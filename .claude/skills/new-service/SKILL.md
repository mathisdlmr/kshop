---
name: new-service
description: Crée un nouveau service kshop (NestJS, Go ou Python) avec l'arborescence et les branchements attendus. À utiliser pour les tâches de la roadmap qui ajoutent un dossier sous services/.
argument-hint: <nom-du-service>
---

# Ajouter un service

Le modèle est le dernier service du même langage déjà fusionné : le lire en entier et reprendre sa forme. Pour le premier service d'un langage, suivre `docs/specs/05-regles-de-code.md`.

1. Lire la ligne du service dans `docs/specs/01-architecture.md` : langage, stockage, opérations. Vérifier que son jalon a commencé.
2. Contrats : `contracts/proto/kshop/<nom>/v1/<nom>.proto`, exemples dans `contracts/events/`, génération. Les faire valider avant de continuer.
3. Tables : les écrire dans `docs/specs/04-donnees.md`, puis la migration. Ajouter `outbox` si le service émet, `processed_messages` s'il consomme.
4. Code, dans cet ordre : tables, logique et ses tests, entrées gRPC, entrées RabbitMQ, démarrage. Ne pas créer de fichier vide.
5. Branchements à ne pas oublier :
   - base et utilisateur dans le script d'initialisation de compose
   - variables dans `.env.example`, ports de `docs/specs/05-regles-de-code.md`
   - `/healthz`, `/metrics`, arrêt propre sur `SIGTERM`, le délai d'arrêt du chart dépasse 30 s pour un service qui consomme, à vérifier dans le conteneur (`docker compose stop` en moins de 2 s, code 0)
   - étape dans le `Dockerfile` de la racine (TypeScript), service dans `docker-compose.yaml`, image dans la CI
   - bloc dans `services` du chart (`deploy/chart/values.yaml`) : la base et la règle réseau en découlent ; l'ajouter aussi aux `clients` des services qu'il appelle
   - une instance d'`outbox-relay` si le service émet
6. README d'une page : rôle, opérations gRPC, messages reçus et envoyés, tables, variables, commande de lancement.
7. Lancer le service, exécuter le « résultat visible » de la tâche, puis faire relire par `simplicity-reviewer`.
