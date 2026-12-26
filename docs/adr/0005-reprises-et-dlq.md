# 0005 : `reject` et reprises différées de RabbitMQ, jamais `nack`

Statut : accepté (2026-12-23)

## Problème

Quand un traitement échoue, il faut retenter sans boucler à l'infini et sans perdre le message. Une reprise immédiate épuise les tentatives en quelques millisecondes : une coupure de dix secondes de la base enverrait tout en DLQ.

## Choix

- Quorum queues, 5 relivraisons au plus, puis DLQ en mode `at-least-once`.
- Reprises différées intégrées à RabbitMQ (4.3 ou plus récent) : 10, 20, 30, 40 puis 50 secondes.
- `reject` avec `requeue = true` pour retenter, `reject` avec `requeue = false` pour un message illisible.
- `nack` est interdit pour retenter.

Option écartée : des files d'attente intermédiaires avec TTL, la méthode habituelle avant la 4.3. Elle ajoute plusieurs files par service.

## Ce qu'on a appris

Mesuré le 2026-12-23 avec `rabbitmq:4.4-management` (4.4.2) et amqplib 2.4 :

| Cas | Livraisons | Durée | DLQ |
|---|---|---|---|
| `reject`, limite 5 | 6 | instantané | oui |
| `reject`, sans limite déclarée | 21 | instantané | oui (limite par défaut de 20) |
| `nack`, limite 5 | arrêté à 60 | instantané | jamais, le compteur reste à 0 |
| `reject`, limite 5, reprises différées de 1 à 5 s | 6 | 15 s | oui |

L'attente vaut `min` multiplié par le numéro de la tentative, plafonnée à `max`. La [documentation](https://www.rabbitmq.com/docs/quorum-queues) confirme que `nack` ne compte plus depuis la 4.3.

- Un message renvoyé depuis la DLQ garde le compteur de ses anciens essais. Nos bibliothèques le lisent seulement si RabbitMQ signale une relivraison, sinon le premier nouvel essai serait numéroté à la suite des anciens.
- Un service arrêté ne consomme aucun essai : ses messages attendent dans la file. Les essais ne s'épuisent que si le service tourne et que sa base ne répond pas.
