# 0018 : KEDA ajoute des pods quand le travail s'accumule

Statut : accepté (2027-01-01)

## Problème

Deux services prennent du retard sans que leur processeur soit chargé. `payment` attend la réponse d'un paiement lent, `search` attend que Meilisearch ait écrit. L'autoscaler habituel de Kubernetes regarde le processeur ou la mémoire : il ne verrait rien.

## Choix

KEDA lit une mesure dans Prometheus et la donne à l'autoscaler de Kubernetes, qui règle le nombre de pods entre 1 et 3. Le modèle est `deploy/chart/templates/scaling.yaml`.

| Service | Mesure | Un pod de plus tous les |
|---|---|---|
| `payment` | messages dans sa file RabbitMQ | 5 messages |
| `search` | retard de son groupe Kafka | 100 messages |

- **Toujours au moins un pod.** Les deux services répondent aussi en gRPC à la gateway : à zéro, la recherche s'arrêterait. KEDA apporte donc ici la lecture des mesures, pas l'arrêt complet, qui est son autre intérêt.
- **Les mesures viennent de Prometheus**, qui les a déjà pour les alertes. KEDA sait aussi interroger RabbitMQ et Kafka directement, mais il faudrait lui donner un mot de passe et ouvrir deux règles réseau. En échange, sans Prometheus, le nombre de pods ne change plus.
- **Seulement deux services.** `order` et `inventory` supportent plusieurs instances, mais leurs transactions sont courtes et leur retard se rattrape en quelques secondes. Les relais restent à un : deux relais enverraient chaque message deux fois.
- **Trois pods au plus.** Chaque pod de `payment` ouvre ses connexions au même PostgreSQL.

### Trois partitions pour `catalog.events`

Dans un groupe Kafka, une partition n'a qu'un seul lecteur. Avec une partition, un second `search` n'aurait rien à lire. L'[ADR 0015](0015-lecteurs-kafka.md) en avait choisi une seule : ce choix reste valable pour `orders.events`, mais `catalog.events` passe à trois.

- L'ordre n'est plus garanti qu'à l'intérieur d'une partition. C'est suffisant : la clé est l'identifiant du produit, donc les états d'un même produit restent dans l'ordre.
- Quand un lecteur arrive ou part, Kafka redistribue les partitions. Un lecteur ne garde donc plus un message en échec pour le réessayer : il revient en arrière dans la partition. Si la partition a changé de lecteur entre-temps, c'est le nouveau qui le lit. En gardant le message, il pourrait écrire un ancien prix après un nouveau.
- On n'ajoute pas de partitions à un topic qui contient déjà des messages. Kafka choisit la partition d'après la clé **et** leur nombre : l'ancien état d'un produit resterait dans l'une, le nouveau irait dans une autre, et une relecture pourrait les remettre dans le mauvais ordre. Le topic est donc supprimé, recréé, puis rempli par un import. `search` et `catalog-relay` sont arrêtés pendant ce temps : le client Kafka ne reconnaît pas un topic recréé pendant qu'il tourne.

## Limites acceptées

- Les pods en plus accélèrent la lecture de Kafka, pas les recherches. La gateway garde sa connexion gRPC ouverte vers un seul pod ([ADR 0012](0012-grpc-entre-services.md)).
- Prometheus relève les mesures toutes les 30 secondes, et l'autoscaler les lit toutes les 15 secondes. Un pic plus court passe inaperçu. Un pod ajouté reste au moins 5 minutes.
- Un lecteur arrêté pendant une nouvelle répartition attend qu'elle se termine : jusqu'à 14 secondes dans un essai, 42 pour trois arrêts à la suite. Rien n'est perdu.
- Un pod retiré peut interrompre un paiement lent. Il a 75 secondes pour le finir, sinon RabbitMQ redonne le message à un autre.

## Ce qu'on a appris

À compléter après le déploiement.
