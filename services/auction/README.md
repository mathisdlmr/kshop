# auction

Les enchères de la boutique. Le service vend un exemplaire d'une carte à la personne qui offre le plus avant la fin. Les règles sont dans la [spec 03](../../docs/specs/03-commande.md#enchères-m5), les choix dans l'[ADR 0016](../../docs/adr/0016-encheres.md).

## Opérations gRPC

Contrat : [auction.proto](../../contracts/proto/kshop/auction/v1/auction.proto).

| Opération | Effet |
|---|---|
| `CreateAuction` | retire la carte de la vente directe dans `catalog`, puis ouvre l'enchère |
| `GetAuction` | une enchère et ses 10 meilleures offres |
| `ListAuctions` | les enchères, ouvertes d'abord, de toutes les cartes ou d'une seule |
| `PlaceBid` | accepte l'offre si elle dépasse la meilleure et si l'enchère n'est pas finie |

`PlaceBid` demande les métadonnées `x-user-id` et `x-user-email`. Pour lire, elles sont facultatives : elles servent à dire à une personne quelles offres sont les siennes. Le service ne dit jamais de qui viennent les autres. `CreateAuction` ne vérifie pas le rôle `admin` : c'est la gateway qui le fait.

Deux offres au même prix arrivent ensemble ? PostgreSQL les traite l'une après l'autre, et la seconde est refusée (`FAILED_PRECONDITION`). Tout tient dans la requête `UPDATE` de `placeBid`.

## Clôture

Chaque seconde, le service passe à `CLOSED` les enchères dont l'heure est passée. S'il y a une offre, il écrit dans l'`outbox` un message `order.create`, avec la carte, le prix et la personne gagnante. [outbox-relay](../outbox-relay/README.md) le publie dans RabbitMQ, et `order` crée la commande. `auction` ne reçoit aucun message.

Si le service était arrêté à la fin d'une enchère, il la ferme dès son redémarrage. Aucune offre n'a pu passer entre-temps, car `PlaceBid` compare aussi l'heure.

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/main.ts` | démarrage, `/healthz`, `/metrics` |
| `src/auction.module.ts` | connexion à la base et à `catalog` |
| `src/auction.controller.ts` | traduit les messages gRPC |
| `src/auction.service.ts` | création, lecture, offres et clôture (`closeEnded`) |
| `src/auction.closer.ts` | appelle `closeEnded` chaque seconde |
| `prisma/` | tables `auctions`, `bids` et `outbox`, et leurs migrations |

## Variables

| Variable | Rôle |
|---|---|
| `AUCTION_DATABASE_URL` | connexion PostgreSQL |
| `CATALOG_GRPC_URL` | adresse gRPC de `catalog` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | où envoyer les traces ; facultative, rien n'est envoyé sans elle |

## Lancer

PostgreSQL doit tourner (voir le [README](../../README.md) de la racine), ainsi que [catalog](../catalog/README.md). Si le `.env` date d'avant ce service, y recopier les nouvelles lignes de `.env.example`. Si la base locale date d'avant, la créer :

```sh
docker compose exec -T postgres bash -s auction < deploy/local/postgres-init.sh
```

Depuis la racine :

```sh
pnpm install
pnpm --filter @kshop/auction migrate   # applique les migrations
pnpm --filter @kshop/auction start     # gRPC sur 50059, /healthz sur 9059
pnpm --filter @kshop/auction test      # demande Docker
```

Ouvrir une enchère d'une heure, en remplaçant l'identifiant par celui d'un produit de `catalog` :

```sh
grpcurl -plaintext -import-path contracts/proto -proto kshop/auction/v1/auction.proto \
  -d "{\"product_id\":\"11111111-1111-4111-8111-111111111111\",\"start_cents\":100,\"ends_at\":\"$(date -u -d '+1 hour' +%FT%TZ)\"}" \
  localhost:50059 kshop.auction.v1.AuctionService/CreateAuction
```

Puis offrir 1,50 €, avec l'identifiant de l'enchère reçu. La même commande lancée une seconde fois est refusée :

```sh
grpcurl -plaintext -import-path contracts/proto -proto kshop/auction/v1/auction.proto \
  -H 'x-user-id: someone' -H 'x-user-email: someone@example.com' \
  -d '{"auction_id":"22222222-2222-4222-8222-222222222222","amount_cents":150}' \
  localhost:50059 kshop.auction.v1.AuctionService/PlaceBid
```

La carte reste ensuite en mode enchères. `SetSaleMode` de [catalog](../catalog/README.md) la remet en vente directe.
