# Produit et périmètre

## Pourquoi ce projet

Apprendre le métier de développeur back-end en partant d'un profil infra et platform engineering. La boutique sert de support : ce qui compte est de comprendre et de savoir expliquer chaque mécanisme.

La règle qui passe avant toutes les autres : chaque service doit être facile à lire pour quelqu'un qui fait de l'infra. Entre deux solutions, on prend la plus simple à lire, même si elle est moins élégante ou moins performante. Les règles concrètes sont dans [05-regles-de-code](05-regles-de-code.md).

## Ce que le projet fait pratiquer

- gRPC, RabbitMQ et Kafka, chacun dans le rôle qui lui convient
- Saga, outbox, idempotence, Dead Letter Queue, cohérence à terme
- NestJS, Go et Python
- Une boutique adaptable à un autre thème que Pokémon
- Un bilan écrit, tenu à jour à chaque jalon dans `docs/bilan.md` (voir [08-roadmap](08-roadmap.md#bilan))

## Parcours utilisateur visé

1. Un visiteur parcourt les cartes, filtre et cherche.
2. Il s'inscrit, remplit son panier et valide sa commande.
3. Il voit sa commande passer de « en cours » à « confirmée » ou « annulée ».
4. Il reçoit un email et retrouve ses cartes dans sa collection.
5. Il peut enchérir sur certaines cartes.
6. Une personne administratrice gère le stock, les enchères et regarde les ventes.

Le paiement est simulé. La page de paiement propose trois moyens de test : accepté, refusé, lent.

## Hors périmètre

Une tâche qui introduit un de ces éléments est refusée.

| Élément | Décision | Raison |
|---|---|---|
| Service d'identité maison | Écarté | Keycloak le fait mieux, et c'est un bon exercice d'intégration |
| Event sourcing | Autre projet | Il complique chaque lecture |
| Service de livraison | Reporté | Il répète les mécanismes de `payment`. La commande s'arrête à `CONFIRMED` |
| OpenSearch, Elasticsearch | Remplacés par Meilisearch | Voir [ADR 0008](../adr/0008-meilisearch.md) |
| ClickHouse | Reporté | PostgreSQL suffit au volume du projet |
| MinIO | Remplacé par Garage | Dépôt archivé, et Garage est déjà installé |
| Avro et Schema Registry | Reporté | Du JSON avec un numéro de version suffit pour commencer |
| WebSocket | Reporté | Interroger la gateway toutes les deux secondes suffit |
| Pact, SonarQube, Harbor, Cosign, Syft | Reporté | Utiles en équipe, ils ralentiraient le démarrage |
| Vault, Kyverno, mTLS, service mesh | Reporté | Sujets d'infra à ajouter une fois les services stables |
| Un dépôt par service | Écarté | Trop de coordination pour une personne |
| CQRS, architecture hexagonale, framework de saga | Écarté | Contraires à la règle de simplicité |
