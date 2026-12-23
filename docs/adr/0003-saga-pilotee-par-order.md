# 0003 : `order` pilote la saga avec un `switch`

Statut : accepté (2026-12-23)

## Problème

Une commande modifie trois bases : `order`, `inventory` et `payment`. Aucune transaction ne les couvre toutes.

## Choix

- `order` envoie les demandes, reçoit les réponses et décide de la suite. Les autres services ne se connaissent pas.
- La saga est un `switch` sur le type du message, avec une condition sur le statut courant.
- Un paiement refusé déclenche `inventory.release`, qui défait la réservation.
- Une commande dont un message est en DLQ reste bloquée jusqu'au renvoi manuel. Pas d'expiration automatique.

Options écartées : une saga où chaque service réagit aux événements des autres, car le déroulé serait dispersé dans trois services ; un framework ou un moteur de workflow, qui cacherait le mécanisme à apprendre.

## Ce qu'on a appris

À compléter en fin de M2.
