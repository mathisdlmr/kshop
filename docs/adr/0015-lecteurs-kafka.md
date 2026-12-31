# 0015 : un lecteur Kafka avance seulement quand il a fini

Statut : accepté (2026-12-28)

## Problème

RabbitMQ efface un message traité. Kafka garde tout, et chaque groupe de lecteurs retient seulement sa position dans le topic. Il faut choisir quand cette position avance, ce que devient un message impossible à traiter, et comment tout relire.

## Choix

- Un groupe par service : `search`, `collection`, `analytics`. Chacun lit à son rythme, sans gêner les autres.
- La position avance après l'écriture en base, jamais avant. Un arrêt entre les deux fait relire le message : le traitement doit donc supporter les doublons.
- `collection` et `analytics` les ignorent avec `processed_messages`, comme pour RabbitMQ. `search` n'en a pas besoin : écrire deux fois le même produit donne le même index.
- Si la base ou Meilisearch ne répond pas, le lecteur réessaie le même message et n'avance pas dans cette partition. L'ordre est conservé, et le retard se voit dans les mesures.
- Un message illisible est journalisé en `error`, puis passé. Il reste dans Kafka : après correction du code, on relit. Il n'y a donc pas de DLQ.
- Relire tout : arrêter le service, vider ses tables (sauf les cartes ajoutées à la main, [ADR 0019](0019-cartes-ajoutees-a-la-main.md)) ou son index, remettre son groupe au début, redémarrer. `processed_messages` est vidée aussi, sinon tout serait ignoré.
- Une seule partition par topic. L'ordre est alors total, et un seul lecteur par groupe suffit au volume de la boutique. L'[ADR 0018](0018-mise-a-l-echelle.md) change ce point pour `catalog.events`.

Options écartées :

- Une DLQ comme avec RabbitMQ. Elle évite de bloquer une file, mais ici le message n'est pas perdu et peut être relu.
- S'arrêter sur un message illisible. Rien n'est oublié, mais un seul message fautif bloque toute la recherche.

## Ce qu'on a appris

À compléter en fin de M4.
