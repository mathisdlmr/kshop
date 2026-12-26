# 0006 : amqplib directement, sans le transport RabbitMQ de NestJS

Statut : accepté (2026-12-23)

## Problème

`@nestjs/microservices` propose un transport RabbitMQ, mais il enveloppe chaque message dans son propre format `{ pattern, data }`. Les services Go et `outbox-relay` échangent l'enveloppe commune de kshop avec les services NestJS.

## Choix

Les services NestJS utilisent `amqplib` à travers `packages/nest-kit`, qui fait la même chose que `packages/go-kit` : se connecter, déclarer la file et sa DLQ, consommer avec trois issues possibles. NestJS garde son transport gRPC, qui ne pose pas ce problème.

Adapter le transport avec un sérialiseur sur mesure était possible, mais plus difficile à lire que l'appel direct.

## Ce qu'on a appris

- La réception des messages tient en environ 200 lignes par langage, reconnexion et arrêt propre compris. Les deux versions ont la même forme, donc en comprendre une suffit.
- Lire un message est la partie facile. L'essentiel du code traite les coupures : se reconnecter, finir le message en cours avant de s'arrêter, ne pas attendre sans fin un RabbitMQ figé.
