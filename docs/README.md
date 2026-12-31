# kshop : dossier de conception

kshop est une boutique de cartes Pokémon en microservices, construite pour apprendre le back-end et le system design en partant d'un profil infra. Il n'y a ni vrai paiement, ni mise en production publique.

Les specs font foi. Si le code et une spec se contredisent, on le signale et on corrige l'un des deux dans la même PR.

## Specs

| Fichier | À lire quand on travaille sur |
|---|---|
| [00-produit](specs/00-produit.md) | le périmètre, les objectifs, ce qui est exclu |
| [01-architecture](specs/01-architecture.md) | un service, un appel gRPC, une route REST |
| [02-messages](specs/02-messages.md) | RabbitMQ, Kafka, l'outbox, les reprises, les DLQ |
| [03-commande](specs/03-commande.md) | la saga : `order`, `inventory`, `payment` |
| [04-donnees](specs/04-donnees.md) | une table, une migration |
| [05-regles-de-code](specs/05-regles-de-code.md) | n'importe quel code : simplicité, arborescence, tests, ports |
| [06-catalogue-et-themes](specs/06-catalogue-et-themes.md) | l'importeur, les images, les thèmes |
| [07-deploiement](specs/07-deploiement.md) | le cluster, la CI, l'observabilité, la mémoire |
| [08-roadmap](specs/08-roadmap.md) | les jalons et les tâches |
| [09-interface](specs/09-interface.md) | une page de `web`, à partir de la maquette [rayons.html](design/rayons.html), et [encheres.html](design/encheres.html) pour les enchères |

## Procédures

| Fichier | Quand |
|---|---|
| [dlq](runbooks/dlq.md) | un message est en DLQ, ou pour s'entraîner à une panne |
| [lecteur-kafka-arrete](runbooks/lecteur-kafka-arrete.md) | `search`, `collection` ou `analytics` ne lit plus Kafka |
| [relecture-kafka](runbooks/relecture-kafka.md) | l'index de recherche, la collection ou les ventes sont à reconstruire |

Ce que chaque jalon a appris est dans le [bilan](bilan.md).

## Décisions (ADR)

Une page par décision : le problème, le choix, ce qu'on a appris. La dernière partie se remplit à la fin du jalon qui met la décision en pratique. Pour revenir sur une décision acceptée, on écrit un nouvel ADR qui remplace l'ancien.

| ADR | Décision | Statut |
|---|---|---|
| [0001](adr/0001-un-seul-depot.md) | Un seul dépôt Git, un seul module Go | accepté |
| [0002](adr/0002-un-role-par-outil.md) | REST, gRPC, RabbitMQ et Kafka ont chacun un rôle | accepté |
| [0003](adr/0003-saga-pilotee-par-order.md) | `order` pilote la saga avec un `switch` | accepté |
| [0004](adr/0004-outbox-et-idempotence.md) | Table outbox, relais, table `processed_messages` | accepté |
| [0005](adr/0005-reprises-et-dlq.md) | `reject` et reprises différées de RabbitMQ, jamais `nack` | accepté |
| [0006](adr/0006-amqplib-sans-transport-nestjs.md) | amqplib directement, sans le transport RabbitMQ de NestJS | accepté |
| [0007](adr/0007-une-base-par-service.md) | Un cluster PostgreSQL, une base et un utilisateur par service | accepté |
| [0008](adr/0008-meilisearch.md) | Meilisearch pour la recherche | accepté |
| [0009](adr/0009-images-servies-par-la-gateway.md) | Les images passent par la gateway | accepté |
| [0010](adr/0010-acces-prive.md) | Boutique derrière Cloudflare Access | accepté |
| [0011](adr/0011-produit-masque.md) | `sale_mode = hidden` remplace `product.deleted` | accepté |
| [0012](adr/0012-grpc-entre-services.md) | gRPC entre les services, avec un contrat écrit d'abord | accepté |
| [0013](adr/0013-traces.md) | Traces OpenTelemetry, qui traversent RabbitMQ grâce à l'outbox | accepté |
| [0014](adr/0014-connexion-par-la-gateway.md) | La gateway gère la connexion et garde le jeton dans un cookie | accepté |
| [0015](adr/0015-lecteurs-kafka.md) | Un lecteur Kafka avance seulement quand il a fini | accepté |
| [0016](adr/0016-encheres.md) | PostgreSQL arbitre les offres et la clôture des enchères | accepté |
| [0017](adr/0017-relais-ou-debezium.md) | Garder `outbox-relay` plutôt que Debezium | proposé |
| [0018](adr/0018-mise-a-l-echelle.md) | KEDA ajoute des pods quand le travail s'accumule | proposé |
| [0019](adr/0019-cartes-ajoutees-a-la-main.md) | Les cartes ajoutées à la main ont leur propre table | proposé |
| [0020](adr/0020-vrais-emails-avec-resend.md) | De vrais emails avec Resend, Mailpit pour les essais | proposé |
