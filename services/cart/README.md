# cart

Le panier de chaque personne : des produits et leurs quantités. Il ne connaît ni les noms, ni les prix, ni le stock, qui appartiennent à `catalog` et `inventory`.

## Opérations gRPC

Contrat : [cart.proto](../../contracts/proto/kshop/cart/v1/cart.proto). La personne vient de la métadonnée `x-user-id`. Sans elle, l'appel donne `UNAUTHENTICATED`.

| Opération | Effet |
|---|---|
| `GetCart` | le panier, vide s'il n'existe pas |
| `SetItem` | fixe la quantité d'un produit, de 0 à 99. 0 le retire. Renvoie tout le panier |
| `ClearCart` | vide le panier |

Un panier contient 100 produits différents au plus, comme une commande. Au-delà, `SetItem` donne `FAILED_PRECONDITION`. Le service n'envoie et ne reçoit aucun message RabbitMQ ou Kafka.

## Données

Redis contient un « hash » par panier, une petite table de champs et de valeurs :

```
cart:<identifiant de la personne>
  <identifiant du produit>  2
  <identifiant du produit>  1
```

La clé expire après 7 jours sans modification, et Redis l'efface tout seul. PostgreSQL demanderait une tâche de nettoyage. En échange, Redis écrit sur le disque de temps en temps seulement : une panne peut perdre la dernière minute de modifications. C'est acceptable pour un panier, pas pour une commande.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/main.ts` | démarrage, `/healthz` |
| `src/cart.module.ts` | assemble le service |
| `src/cart.controller.ts` | traduit les messages gRPC |
| `src/cart.service.ts` | validation et commandes Redis |

## Variables

| Variable | Rôle |
|---|---|
| `REDIS_URL` | connexion à Redis |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | où envoyer les traces ; facultative, rien n'est envoyé sans elle |

## Lancer

Redis doit tourner (voir le [README](../../README.md) de la racine). Si le `.env` date d'avant le panier, y recopier `REDIS_URL` de `.env.example`.

```sh
pnpm --filter @kshop/cart start   # gRPC sur 50055, /healthz sur 9055
pnpm --filter @kshop/cart test    # demande Docker
```

Remplir puis lire un panier, depuis la racine du dépôt :

```sh
grpcurl -plaintext -import-path contracts/proto -proto kshop/cart/v1/cart.proto \
  -H 'x-user-id: someone' -d '{"product_id":"01a2a476-dc8a-74d9-8207-58e6bedc4384","quantity":2}' \
  localhost:50055 kshop.cart.v1.CartService/SetItem

grpcurl -plaintext -import-path contracts/proto -proto kshop/cart/v1/cart.proto \
  -H 'x-user-id: someone' localhost:50055 kshop.cart.v1.CartService/GetCart

docker compose exec redis redis-cli TTL cart:someone   # secondes avant l'effacement
```
