# Messages : RabbitMQ, Kafka, outbox

Les comportements de RabbitMQ marqués « mesuré » ont été vérifiés le 2026-12-23 sur `rabbitmq:4.4-management` (4.4.2). Le détail est dans l'[ADR 0005](../adr/0005-reprises-et-dlq.md).

## Enveloppe commune

Les messages RabbitMQ et Kafka sont en JSON. Protobuf est réservé à gRPC.

```json
{
  "id": "0193f0a2-7c1e-7b52-9d0e-2f6f1f0c9a11",
  "type": "inventory.reserve",
  "version": 1,
  "occurred_at": "2026-12-22T10:00:00Z",
  "data": {}
}
```

- `id` est l'identifiant de la ligne outbox. Il ne change pas si le message est republié.
- Un nouveau champ facultatif garde la même `version`. Un champ retiré ou dont le sens change l'augmente.
- Un consommateur ignore les champs qu'il ne connaît pas.
- L'en-tête `traceparent` accompagne le message (en-tête AMQP ou Kafka), hors de l'enveloppe. Le consommateur continue ainsi la trace de l'émetteur ([ADR 0013](../adr/0013-traces.md)).
- `contracts/events/<type>.json` contient un exemple de chaque message. Les tests des producteurs et des consommateurs lisent ce fichier.

## Messages RabbitMQ

Un exchange `direct`, durable, nommé `kshop`. La clé de routage est le `type` du message.

| Type | De | Vers | `data` | Jalon |
|---|---|---|---|---|
| `inventory.reserve` | order | inventory | `order_id`, `lines[]` (`product_id`, `quantity`) | M2 |
| `inventory.confirm` | order | inventory | `order_id` | M2 |
| `inventory.release` | order | inventory | `order_id` | M2 |
| `inventory.reserved` | inventory | order | `order_id` | M2 |
| `inventory.rejected` | inventory | order | `order_id`, `reason` | M2 |
| `payment.charge` | order | payment | `order_id`, `amount_cents`, `payment_method` | M2 |
| `payment.succeeded` | payment | order | `order_id`, `payment_id` | M2 |
| `payment.failed` | payment | order | `order_id`, `payment_id`, `reason` | M2 |
| `notification.send` | order | notification | `to`, `template`, `params` | M3 |
| `order.create` | auction | order | `auction_id`, `user_id`, `user_email`, `product_id`, `name`, `image_url`, `category`, `price_cents` | M5 |

`notification.send` est générique : `template` choisit le texte de l'email et `params` contient ses valeurs. `notification` ne rappelle donc aucun service.

| `template` | Envoyé quand | `params` |
|---|---|---|
| `order_confirmed` | la commande passe à `CONFIRMED` | `order_id`, `total_cents`, `lines[]` (`name`, `quantity`, `unit_price_cents`) |

Un `template` inconnu est un message illisible : DLQ immédiate. `to` ne va jamais dans les logs. Un email peut partir deux fois (voir [plus bas](#idempotence)).

### Files

Chaque service consommateur a une seule file, qui porte son nom, et une DLQ : `inventory` et `inventory.dlq`, `order` et `order.dlq`, etc. Seul le consommateur déclare sa file, sa DLQ et ses liaisons, au démarrage. L'exchange `kshop` est déclaré par tous ceux qui se connectent, relais compris : le premier démarré le crée.

| Argument de la file | Valeur | Effet |
|---|---|---|
| `x-queue-type` | `quorum` | file durable |
| `x-delivery-limit` | `5` | DLQ après 5 relivraisons (mesuré : 6 livraisons en tout) |
| `x-dead-letter-exchange` | `""` | exchange par défaut |
| `x-dead-letter-routing-key` | `<service>.dlq` | la DLQ |
| `x-dead-letter-strategy` | `at-least-once` | le passage en DLQ ne perd pas de message |
| `x-overflow` | `reject-publish` | exigé par `at-least-once` |
| `x-delayed-retry-type` | `all` | une relivraison attend au lieu d'être immédiate |
| `x-delayed-retry-min` | `10000` | attente de 10 s, puis 20, 30, 40 et 50 : 150 s en tout |
| `x-delayed-retry-max` | `60000` | plafond |

Les deux durées viennent de `RETRY_MIN_MS` et `RETRY_MAX_MS`, pour que les tests n'attendent pas. La DLQ est une quorum queue sans autre argument.

RabbitMQ refuse de redéclarer une file avec d'autres arguments (`PRECONDITION_FAILED`). En local, on supprime la file. Sur le cluster, on la vide d'abord.

Les reprises différées demandent RabbitMQ 4.3 ou plus récent. La même version est épinglée dans `docker-compose.yaml` et dans le chart.

### Traiter un message

`prefetch` vaut 1. Un traitement dure 30 secondes au plus : `go-kit` l'interrompt. En NestJS, rien ne l'interrompt, donc chaque appel fait par le traitement doit avoir son propre délai (Prisma annule une transaction au bout de 5 secondes). `notification` peut dépasser les 30 secondes avec un serveur de mail très lent : l'arrêter à ce moment donne au pire un email en double. Le code est dans `packages/go-kit/rabbitmq.go` et `packages/nest-kit/src/rabbitmq.ts`, qui font la même chose. Il y a exactement trois issues :

| Situation | Action |
|---|---|
| Traité, déjà traité, ou refus métier (stock insuffisant, paiement refusé) | `ack`, après le commit |
| Panne passagère (base ou réseau indisponible) | `reject` avec `requeue = true` |
| Message illisible, `id` qui n'est pas un UUID, ou type inconnu | `reject` avec `requeue = false` : DLQ immédiate |

Ne jamais utiliser `nack` avec `requeue = true`. Depuis RabbitMQ 4.3, il n'incrémente pas le compteur de relivraisons et le message tourne sans fin (mesuré : 60 livraisons en une demi-seconde, compteur toujours à 0).

Si la connexion à RabbitMQ est perdue, le service continue de tourner et se reconnecte toutes les 5 secondes. Un message en cours est alors livré de nouveau.

Un refus métier est une réponse normale, pas une erreur. Il ne va jamais en DLQ.

### DLQ

Un message en DLQ bloque la commande concernée dans son état : il n'y a pas d'annulation automatique. Si c'est `inventory.confirm` ou `inventory.release`, la commande est déjà terminée et c'est son stock qui reste réservé. Si c'est `notification.send`, seul l'email manque. Si c'est `order.create`, la personne qui a gagné l'enchère n'a pas encore de commande. Une alerte se déclenche dès qu'une DLQ n'est pas vide. On corrige la cause, puis on renvoie le message dans sa file avec « Move messages » dans l'interface RabbitMQ (plugins `rabbitmq_shovel` et `rabbitmq_shovel_management`). Son `id` ne change pas, donc le rejouer est sans danger. Il garde en revanche l'en-tête `x-delivery-count` de ses anciens essais (mesuré) : les bibliothèques ne le lisent que si RabbitMQ signale une relivraison. La procédure est dans [runbooks/dlq.md](../runbooks/dlq.md).

## Outbox

Un service n'écrit jamais directement dans un broker. Il insère le message dans sa table `outbox`, dans la même transaction que son changement d'état. `outbox-relay` le publie ensuite.

Boucle du relais vers RabbitMQ, toutes les 500 ms (pour Kafka, voir [plus bas](#topics-kafka-m4)) :

1. Lire jusqu'à 100 lignes sans `topic` où `sent_at IS NULL`, triées par `seq`.
2. Publier chacune avec `mandatory` et la colonne `traceparent` en en-tête, et attendre la confirmation du broker.
3. Remplir `sent_at` seulement si le message est confirmé et n'a pas été retourné.
4. Si le message n'est pas arrivé dans une file, journaliser et passer à la ligne suivante. Il sera relu au tour suivant, qui attend alors 5 secondes au lieu de 500 ms pour ne pas remplir les logs. Les autres messages prennent donc jusqu'à 5 secondes de retard.
5. Si RabbitMQ ou la base ne répond plus, se reconnecter après 5 secondes.

- `mandatory` est indispensable : sans lui, RabbitMQ confirme puis jette un message dont la file n'existe pas encore (mesuré). C'est le cas si `inventory` n'a jamais démarré.
- On filtre sur `sent_at IS NULL` et jamais sur « `seq` supérieur au dernier lu » : deux transactions peuvent être validées dans le désordre et une ligne serait oubliée.
- Cent messages bloqués en tête empêcheraient les suivants de partir. Ce cas demande un consommateur jamais démarré et cent commandes : l'alerte sur les commandes en attente ([spec 07](07-deploiement.md#observabilité)) le rendra visible.
- Le relais a un seul réplica par base, remplacé avec la stratégie `Recreate`. Il n'a donc pas besoin de verrou.
- Le relais peut publier deux fois le même message s'il s'arrête entre les étapes 2 et 3. Les consommateurs doivent donc être idempotents.

## Idempotence

Chaque consommateur qui a une base suit cette séquence :

```
début de transaction
  INSERT INTO processed_messages (id) ... ON CONFLICT DO NOTHING
  si aucune ligne insérée : fin, message déjà traité
  changement d'état
  INSERT INTO outbox (réponse éventuelle)
commit
ack
```

Côté Go, `HandleOnce` et `Send`, dans `packages/go-kit/messages.go`, font cette séquence. Côté NestJS, ce sont `alreadyHandled` et les deux fonctions qui l'appellent, dans `services/order/src/order.service.ts`, et côté Python `handle_event`, dans `services/analytics/consumer.py`. Chaque service NestJS a son propre client Prisma, donc `nest-kit` ne peut pas s'en charger.

`notification` fait exception. Un email ne s'annule pas avec une transaction, donc il envoie puis enregistre l'`id`. Un arrêt entre les deux produit un email en double, ce qui est accepté : un email perdu gênerait davantage.

## Topics Kafka (M4)

| Topic | Événements | Clé | Partitions | Lecteurs | Conservation |
|---|---|---|---|---|---|
| `catalog.events` | `product.upserted` | identifiant du produit | 3 | search | `cleanup.policy=compact` |
| `orders.events` | `order.created`, `order.confirmed`, `order.cancelled` | identifiant de la commande | 1 | collection, analytics | `retention.ms=-1` |

- En local, `deploy/local/kafka-topics.sh` crée `catalog.events` et `orders.events`. Sur le cluster, ce sont les `KafkaTopic` de `deploy/chart/templates/kafka.yaml`. Kafka refuse un topic inconnu : une faute dans un nom ne crée pas de topic vide.
- Kafka envoie les messages d'une même clé dans la même partition, et chaque partition n'a qu'un lecteur par groupe. L'ordre des états d'un produit est donc gardé, même avec trois `search` ([ADR 0018](../adr/0018-mise-a-l-echelle.md)). Ne pas ajouter de partitions à un topic déjà rempli : le supprimer, le recréer, puis relancer l'import.
- Un lecteur avance seulement quand il a fini de traiter le message ([ADR 0015](../adr/0015-lecteurs-kafka.md)). Pour les services Go, c'est `Reader`, dans `packages/go-kit/kafka.go`. Pour `analytics`, c'est `read_topic`, dans `services/analytics/reader.py`.
- La conservation illimitée permet de reconstruire les achats de `collection` et `analytics` en relisant Kafka. La valeur par défaut est de 7 jours.
- Un événement contient toutes les données utiles : le lecteur ne rappelle jamais le service d'origine.
- L'email de l'utilisateur n'est jamais écrit dans Kafka, où rien ne s'efface.
- Seuls `outbox-relay`, les services Go (franz-go) et `analytics` (Python) parlent à Kafka. On évite ainsi `kafkajs`.
- Pour Kafka, le relais a une boucle séparée, qui s'arrête à la première ligne en échec afin de garder l'ordre des événements d'une même clé. Une panne de Kafka ne retarde pas les messages RabbitMQ.

Le contenu de `data` :

| Événement | `data` |
|---|---|
| `product.upserted` | `product_id`, `sku`, `name`, `description`, `price_cents`, `image_url`, `category`, `sale_mode`, `attributes` (objet) |
| `order.created`, `order.confirmed` | `order_id`, `user_id`, `total_cents`, `lines[]` (`product_id`, `name`, `image_url`, `category`, `unit_price_cents`, `quantity`) |
| `order.cancelled` | `order_id`, `user_id`, `reason` |

Un message n'est ajouté que lorsque son destinataire existe : `notification.send` en M3, les événements Kafka en M4.
