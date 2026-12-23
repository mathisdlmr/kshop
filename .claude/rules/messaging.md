---
paths:
  - "services/**"
  - "packages/**"
  - "contracts/events/**"
---

# Messages

Référence : `docs/specs/02-messages.md`. Les pièges à ne pas réintroduire :

- Publier = insérer dans `outbox`, dans la même transaction que le changement d'état. Seul `outbox-relay` parle au broker pour émettre.
- Séquence d'un consommateur : `processed_messages`, changement d'état, `outbox`, commit, puis `ack`.
- Panne passagère : `reject(requeue=true)`. Message illisible : `reject(requeue=false)`. Refus métier : `ack` et message de réponse. Jamais `nack` pour retenter, il boucle sans fin.
- Seul le consommateur déclare sa file et sa DLQ, avec exactement les arguments de la spec.
- Le relais publie avec `mandatory` et attend la confirmation. Il filtre sur `sent_at IS NULL`, jamais sur un dernier `seq` lu.
- Pas de transport RabbitMQ de NestJS (ADR 0006), pas de `kafkajs`.
- Un nouveau message commence par son exemple dans `contracts/events/<type>.json` et sa ligne dans la spec.
