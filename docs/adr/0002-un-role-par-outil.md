# 0002 : REST, gRPC, RabbitMQ et Kafka ont chacun un rôle

Statut : accepté (2026-12-23)

## Problème

Le projet veut pratiquer quatre moyens de communication. Sans règle, on finirait par en choisir un au hasard à chaque besoin.

## Choix

- REST entre le navigateur et la gateway.
- gRPC quand l'appelant a besoin d'une réponse tout de suite.
- RabbitMQ pour demander une action à un service précis. Le message disparaît une fois traité.
- Kafka pour annoncer un fait que plusieurs services lisent, et peuvent relire plus tard.
- Un même message ne passe jamais par les deux brokers.

Kafka seul aurait suffi techniquement. Garder les deux est un choix d'apprentissage, qui coûte environ 2 Gio de mémoire et un opérateur de plus.

## Ce qu'on a appris

À compléter en fin de M4.
