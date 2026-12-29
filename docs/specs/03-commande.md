# Parcours d'une commande

`order` pilote toute la commande. Pour comprendre le déroulé, il suffit de lire ce service.

```mermaid
sequenceDiagram
  participant G as gateway
  participant O as order
  participant I as inventory
  participant P as payment
  G->>O: CreateOrder (gRPC)
  O-->>G: commande PENDING
  O->>I: inventory.reserve
  I->>O: inventory.reserved
  Note over O: RESERVED
  O->>P: payment.charge
  alt paiement accepté
    P->>O: payment.succeeded
    Note over O: CONFIRMED
    O->>I: inventory.confirm
  else paiement refusé
    P->>O: payment.failed
    Note over O: CANCELLED
    O->>I: inventory.release
  end
```

## Créer la commande

`CreateOrder` fait, dans l'ordre :

1. Vérifier l'entrée : clé d'idempotence de 1 à 100 lettres, chiffres, `-` ou `_`, entre 1 et 100 lignes (la limite de `GetProducts`), quantités entre 1 et 99, pas de produit en double, moyen de paiement connu.
2. Chercher une commande avec le même couple (`user_id`, `idempotency_key`). Si elle existe, la renvoyer telle quelle.
3. Demander les produits à `catalog`. Un produit absent donne `NOT_FOUND`. Un produit dont `sale_mode` n'est pas `direct` donne `FAILED_PRECONDITION`.
4. Dans une transaction, enregistrer la commande `PENDING`, ses lignes et `inventory.reserve` dans l'outbox.

Deux requêtes simultanées avec la même clé passent toutes les deux l'étape 2. La contrainte d'unicité fait échouer la seconde, qui relit alors la commande et la renvoie.

Les lignes copient le nom, l'image et le prix au moment de l'achat. Un changement de prix ne modifie pas une commande passée.

La clé d'idempotence est générée par `web` à l'ouverture de la page de paiement. Un double clic ou une page renvoyée réutilisent donc la même.

## La saga

La saga est un `switch` sur le type du message. Tout le reste de la logique de commande tient dans ce tableau.

| Message reçu | Statut attendu | Nouveau statut | Messages envoyés |
|---|---|---|---|
| `inventory.reserved` | `PENDING` | `RESERVED` | `payment.charge` |
| `inventory.rejected` | `PENDING` | `CANCELLED` (`out_of_stock`) | `order.cancelled` (Kafka) |
| `payment.succeeded` | `RESERVED` | `CONFIRMED` | `inventory.confirm`, `notification.send`, `order.confirmed` (Kafka) |
| `payment.failed` | `RESERVED` | `CANCELLED` (`payment_declined`) | `inventory.release`, `order.cancelled` (Kafka) |

Le changement s'écrit avec une condition sur le statut (`UPDATE ... WHERE id = ? AND status = ?`). Si aucune ligne n'est modifiée, le message n'était pas attendu : on journalise un avertissement, on fait `ack` et on n'envoie rien.

`CONFIRMED` et `CANCELLED` sont définitifs.

## Réserver le stock

`inventory` traite toutes les lignes ou aucune. Pour chaque ligne, triée par `product_id` afin d'éviter les interblocages :

```sql
UPDATE stock SET available = available - $2, reserved = reserved + $2
WHERE product_id = $1 AND available >= $2;
```

Si une ligne échoue, un retour au savepoint annule les précédentes. La transaction enregistre quand même le message comme traité et répond `inventory.rejected`.

| Message | Effet sur les réservations `RESERVED` de la commande |
|---|---|
| `inventory.confirm` | `reserved` diminue, la réservation passe à `CONFIRMED` |
| `inventory.release` | `reserved` diminue, `available` augmente, la réservation passe à `RELEASED` |

## Simuler le paiement

Dans `payment.charge`, `payment_method` est le nom de l'énumération gRPC en minuscules et sans préfixe : `PAYMENT_METHOD_TEST_SUCCESS` devient `test_success`.

| `payment_method` | Résultat |
|---|---|
| `test_success` | `payment.succeeded` |
| `test_declined` | `payment.failed`, motif `card_declined` |
| `test_slow` | attend 10 s, puis `payment.succeeded` |

L'attente a lieu avant la transaction, pour ne pas garder une connexion ouverte. Pendant ces 10 secondes, les autres paiements attendent dans la file. Une seule ligne `payments` existe par commande (contrainte d'unicité sur `order_id`).

## Pannes et réactions

| Situation | Réaction |
|---|---|
| Stock insuffisant | Commande annulée, rien à défaire |
| Paiement refusé | `inventory.release` rend la carte au stock : c'est la compensation |
| Service arrêté | Le message attend dans sa file, la commande reprend au redémarrage |
| Message reçu deux fois | Son `id` figure dans `processed_messages` : il est ignoré |
| Panne de base de moins de 150 s | Les reprises différées suffisent |
| Panne plus longue ou message impossible à traiter | DLQ, alerte, puis renvoi manuel. En attendant, la commande reste `PENDING` ou `RESERVED`, ou bien son stock reste réservé si elle est déjà terminée |

Il n'y a pas d'expiration automatique des commandes bloquées. Une annulation sur minuterie pourrait croiser un paiement accepté en retard, et ce cas demande un remboursement que le projet ne simule pas. La mesure « commandes en attente » rend le blocage visible.

## Panier (M3)

Le navigateur envoie les lignes que la page affiche, comme en M2. La gateway appelle `CreateOrder`, puis `ClearCart`. Elle ne relit pas `cart` : si la réponse d'un achat se perd, le panier est déjà vide au nouvel essai, et il faut pourtant retrouver la même commande. La personne achète aussi exactement ce qu'elle a vu. Si `ClearCart` échoue, elle journalise et répond normalement : le panier garde ses articles, la commande est bien passée. Deux onglets ont une limite acceptée : une carte ajoutée dans l'un disparaît si on achète dans l'autre, qui ne l'affiche pas, et acheter le même panier dans chacun donne deux commandes. Le panier ne contient que des `product_id` et des quantités. Les prix affichés viennent de `catalog`.

## Enchères (M5)

- Une carte aux enchères est un produit avec `sale_mode = auction`. Pour créer une enchère, `auction` appelle d'abord `SetSaleMode`, dont la réponse contient le nom, l'image et l'extension, puis enregistre l'enchère. Si l'enregistrement échoue, la carte n'est plus achetable et il suffit de recommencer. L'ordre inverse laisserait une carte vendue des deux façons.
- Après la clôture, la carte garde ce mode : on ouvre une autre enchère ou on la remet en vente directe. La gateway refuse la remise en vente si une enchère est ouverte. Limite acceptée : une enchère créée au même instant peut passer entre les deux appels.
- Une enchère vend un seul exemplaire. `auction` ne regarde pas le stock : s'il n'y en a plus, la commande de la personne gagnante est annulée comme une autre (`out_of_stock`).
- À la clôture, `auction` envoie `order.create` avec le prix gagnant. `order` crée la commande à ce prix, sans appeler `CreateOrder`, avec `auction:<auction_id>` comme clé d'idempotence (`CreateOrder` refuse le `:`, donc personne ne peut prendre cette clé avant), et `test_success` comme moyen de paiement. La saga s'applique ensuite sans changement, et l'email de confirmation annonce la victoire.
- Les offres sont ajoutées à une table et jamais modifiées. Une offre n'est acceptée que si elle dépasse la meilleure en cours ([ADR 0016](../adr/0016-encheres.md)).
- Le navigateur interroge la gateway toutes les deux secondes.
