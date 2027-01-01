# 0004 : table outbox, relais et table `processed_messages`

Statut : accepté (2026-12-23)

## Problème

Enregistrer une commande puis publier un message sont deux écritures distinctes. Un arrêt entre les deux laisse une commande sans message, ou un message sans commande.

## Choix

- Le service écrit le message dans sa table `outbox`, dans la même transaction que son changement d'état.
- `outbox-relay`, un petit programme Go, publie les lignes non envoyées. Une instance par base.
- Le relais publie avec `mandatory` et attend la confirmation avant de remplir `sent_at`.
- Un message peut donc partir deux fois. Chaque consommateur enregistre l'`id` reçu dans `processed_messages`, dans la transaction de son traitement.

Debezium, qui lit le journal de PostgreSQL, ferait le même travail que le relais. Commencer par lui cacherait le mécanisme. L'[ADR 0017](0017-relais-ou-debezium.md) compare les deux.

## Ce qu'on a appris

Mesuré le 2026-12-23 sur RabbitMQ 4.4.2 : un message publié vers une clé sans file est confirmé sans erreur, puis perdu. Avec `mandatory`, il est retourné à l'émetteur. Une confirmation seule ne prouve donc pas que le message est dans une file.

- Le test de bout en bout renvoie chaque message une seconde fois. Sans `processed_messages`, il échoue.
- L'outbox garde aussi la trace d'une requête, dans la colonne `traceparent`. Sans elle, le suivi d'une commande s'arrêterait à l'écriture en base ([ADR 0013](0013-traces.md)).
- « Une instance par base » dépend aussi du déploiement. Par défaut, Kubernetes démarre le nouveau pod avant d'arrêter l'ancien : deux relais auraient envoyé les mêmes messages. D'où la stratégie `Recreate` dans le chart.
