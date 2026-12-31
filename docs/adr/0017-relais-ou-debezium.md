# 0017 : garder outbox-relay plutôt que Debezium

Statut : proposé (2026-12-31)

## Problème

`outbox-relay` interroge la table `outbox` toutes les 500 ms. Debezium fait le même travail en lisant le journal de PostgreSQL, et c'est l'outil le plus cité pour cela. Fallait-il l'utiliser ?

Rien n'a été installé. Ce qui concerne Debezium vient de sa documentation, version 3.8. Ce qui concerne le relais a été mesuré dans ce projet.

## Ce qui ne change pas

La table `outbox` et `processed_messages` restent nécessaires. Debezium annonce lui aussi une livraison « au moins une fois » : après un arrêt brutal, un message peut partir deux fois. Il remplace seulement le programme qui lit la table.

## Comparaison

| | `outbox-relay` | Debezium |
|---|---|---|
| Lecture | une requête SQL toutes les 500 ms | le journal de PostgreSQL, en continu |
| Délai | jusqu'à 500 ms par message | plus court, pas mesuré |
| Travail pour la base | une requête par tour, même sans message | aucune requête, mais `wal_level=logical` et un slot de réplication par base |
| Broker arrêté | les lignes attendent dans la table | le slot garde le journal sur le disque, sans limite par défaut (`max_slot_wal_keep_size = -1`) |
| RabbitMQ | `mandatory` : un message sans file est retourné, puis réessayé | attend la confirmation. Sa documentation ne parle pas des messages retournés |
| Kafka et RabbitMQ depuis la même table | oui, selon la colonne `topic` | un connecteur et un slot par destination |
| Déploiement | un programme de 12 à 28 Mio par base, mesuré | une instance de Debezium Server par connecteur, ou Kafka Connect |
| Code à maintenir | 322 lignes de Go | aucune, mais une configuration à comprendre |

Deux lignes demandent une explication.

**Le slot de réplication.** PostgreSQL garde tout ce que le slot n'a pas encore lu. Si Debezium reste arrêté, le disque se remplit et la base finit par s'arrêter : une panne de l'envoi des messages devient une panne de la boutique. Avec une limite, PostgreSQL efface le journal, et Debezium perd des messages. Avec le relais, il s'agit de quelques lignes de plus dans une table.

**Les messages retournés.** RabbitMQ confirme un message dont la file n'existe pas, puis le jette ([ADR 0004](0004-outbox-et-idempotence.md)). Le relais demande `mandatory` pour le savoir. Avec Debezium, il faudrait que chaque file existe avant le premier message.

## Choix

Garder `outbox-relay`.

- Son code se lit en entier. C'est le but du projet.
- Quatre services écrivent dans leur `outbox` pour RabbitMQ. Debezium est surtout fait pour Kafka.
- Le délai de 500 ms ne gêne personne : la page d'une commande attend déjà 1,5 seconde entre deux mises à jour.

## Quand choisir Debezium

- Des milliers de messages par seconde, ou un délai sous 100 ms.
- Une base dont on ne peut pas modifier le code. Debezium publie alors les tables elles-mêmes, sans outbox.
- Une équipe qui exploite déjà Kafka Connect.

Entre les deux, `LISTEN` et `NOTIFY` de PostgreSQL réveilleraient le relais dès qu'une ligne arrive. L'interrogation resterait en secours. C'est le premier changement à essayer si le délai devenait gênant.

## Sources

- [Outbox Event Router](https://debezium.io/documentation/reference/stable/transformations/outbox-event-router.html)
- [Debezium Server](https://debezium.io/documentation/reference/stable/operations/debezium-server.html), pour RabbitMQ
- [Connecteur PostgreSQL](https://debezium.io/documentation/reference/stable/connectors/postgresql.html), pour le slot et les doublons
- [Réglages de réplication de PostgreSQL 18](https://www.postgresql.org/docs/18/runtime-config-replication.html)
