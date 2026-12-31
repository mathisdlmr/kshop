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
| Délai | jusqu'à 500 ms par passage, 5 secondes si un message n'a pas de file. Une commande passe par quatre relais | plus court, pas mesuré |
| Débit | moins de 200 messages par seconde : 100 au plus, puis une pause de 500 ms | bien plus élevé, pas mesuré |
| Travail pour la base | une requête par tour, même sans message | aucune requête, mais `wal_level=logical` (déjà le réglage de CloudNativePG) et un slot de réplication par base |
| Broker arrêté | les lignes attendent dans la table | le slot garde le journal sur le disque, sans limite par défaut (`max_slot_wal_keep_size = -1`) |
| RabbitMQ | `mandatory` : un message sans file est retourné, puis réessayé | attend la confirmation. Sa documentation ne parle pas des messages retournés |
| Kafka et RabbitMQ depuis la même table | oui, selon la colonne `topic` | un connecteur et un slot par destination |
| Déploiement | un programme de 12 à 28 Mio par base, mesuré | une instance de Debezium Server par connecteur, ou Kafka Connect |
| Code à maintenir | 322 lignes de Go | aucune, mais une configuration à comprendre |

Deux lignes demandent une explication.

**Le slot de réplication.** PostgreSQL garde tout ce que le slot n'a pas encore lu. Si Debezium reste arrêté, le disque se remplit et la base finit par s'arrêter : une panne de l'envoi des messages devient une panne de la boutique. Avec une limite, PostgreSQL efface le journal, et Debezium perd des messages. Avec le relais, il s'agit de quelques lignes de plus dans une table.

Le problème existe aussi sans panne. Toutes nos bases partagent un seul serveur, donc un seul journal. Le slot d'`auction`, un jour sans enchère, retiendrait ce qu'un import écrit dans `catalog`. Debezium a un réglage pour cela, le « heartbeat », qu'il faut penser à activer.

**Les messages retournés.** RabbitMQ confirme un message dont la file n'existe pas, puis le jette ([ADR 0004](0004-outbox-et-idempotence.md)). Le relais demande `mandatory` pour le savoir. Avec Debezium, il faudrait que chaque file existe avant le premier message.

## Choix

Garder `outbox-relay`.

- Son code se lit en entier. C'est le but du projet.
- Quatre services écrivent dans leur `outbox` pour RabbitMQ. Debezium est surtout fait pour Kafka.
- Une commande est confirmée en 3,5 secondes environ, dont une bonne part à attendre les relais. C'est acceptable : la réponse à l'achat est immédiate, et la page suit l'avancement.

## Quand choisir Debezium

- Plus de messages par seconde que le relais n'en envoie, même amélioré, ou un délai sous 100 ms.
- Une base dont on ne peut pas modifier le code. Debezium publie alors les tables elles-mêmes, sans outbox.
- Une équipe qui exploite déjà Kafka Connect.

Avant d'en arriver là, le relais a deux améliorations simples. Pour le débit : ne pas faire de pause quand les 100 lignes lues étaient toutes prises, car il en reste sans doute. Pour le délai : `LISTEN` et `NOTIFY` de PostgreSQL le réveilleraient dès qu'une ligne arrive, et l'interrogation resterait en secours.

## Sources

- [Outbox Event Router](https://debezium.io/documentation/reference/stable/transformations/outbox-event-router.html)
- [Debezium Server](https://debezium.io/documentation/reference/stable/operations/debezium-server.html), pour RabbitMQ
- [Connecteur PostgreSQL](https://debezium.io/documentation/reference/stable/connectors/postgresql.html), pour le slot et les doublons
- [Réglages de réplication de PostgreSQL 18](https://www.postgresql.org/docs/18/runtime-config-replication.html)
