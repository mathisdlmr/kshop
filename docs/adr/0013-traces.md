# 0013 : des traces OpenTelemetry, qui traversent RabbitMQ

Statut : accepté (2026-12-24)

## Problème

Une commande passe par `gateway`, `order`, `catalog`, `inventory` et `payment`, en partie par des messages. Pour comprendre une commande lente ou bloquée, il faut aujourd'hui comparer les logs de chaque service à la main.

## Choix

- Chaque requête, appel gRPC ou message traité donne un *span* : un nom, un début, une fin. Les spans d'une même commande forment une seule *trace*.
- Un service transmet la trace au suivant avec un texte court, le `traceparent` : dans les métadonnées d'un appel gRPC, dans l'en-tête d'un message RabbitMQ.
- L'outbox garde le `traceparent` dans une colonne. Le relais le copie dans l'en-tête du message. Sans cette colonne, la trace s'arrêterait à l'écriture en base.
- L'attribut `order.id` permet de retrouver la trace d'une commande. Il est posé à la création et sur chaque message, pas sur la lecture : la page des commandes relit sans cesse, et la recherche donnerait trop de résultats.
- Le code est dans `packages/nest-kit/src/tracing.ts` et `packages/go-kit/tracing.go`. Les spans sont envoyés en OTLP à l'adresse `OTEL_EXPORTER_OTLP_ENDPOINT`. Sans cette variable, rien n'est envoyé, mais les logs ont quand même un `trace_id`.
- Une panne du collecteur ne bloque pas la boutique : les spans sont perdus, avec un avertissement dans les logs. Seul l'arrêt d'un service attend, 2 secondes environ.

Option écartée : les instrumentations automatiques d'OpenTelemetry pour Node.js. Elles modifient les bibliothèques au moment où Node les charge, ce qui est délicat avec des modules ES et difficile à suivre en lisant le code. On perd les spans des requêtes SQL, qu'on pourra ajouter si un besoin apparaît.

## Ce qu'on a appris

- Grafana n'affiche que les spans terminés. Un span jamais fermé ne produit aucune erreur, il manque simplement. Les tests vérifient donc ce qui est réellement envoyé.
- Avoir le `trace_id` dans les logs sert même sans Tempo. Au premier déploiement, Tempo avait perdu la trace d'une commande, et les logs ont suffi à suivre tout son parcours.
- Un log écrit hors de toute requête peut garder le `trace_id` de la requête précédente. C'était le cas des avertissements d'envoi, corrigé.
