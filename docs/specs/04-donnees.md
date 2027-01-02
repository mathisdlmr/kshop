# Données

Un cluster PostgreSQL, avec une base et un utilisateur par service ([ADR 0007](../adr/0007-une-base-par-service.md)). Ce SQL est la référence. Côté NestJS, `schema.prisma` produit le même schéma. Les contraintes `CHECK`, l'index partiel de l'outbox et sa colonne `GENERATED ALWAYS AS IDENTITY` ne s'y expriment pas : on les ajoute à la main dans le SQL de la migration. Vérifié avec Prisma 7.10 : `prisma migrate dev` ne cherche pas ensuite à les supprimer. Côté Go, les fichiers de `migrations/` sont du SQL appliqué par goose. Côté Python, `main.py migrate` applique les siens.

Conventions : identifiants en `uuid`, montants en `bigint` et en centimes, dates en `timestamptz`, noms en anglais et `snake_case`.

## Tables communes

Présentes dans la base de chaque service qui émet ou consomme des messages.

```sql
CREATE TABLE outbox (
  id          uuid PRIMARY KEY,                     -- same id as in the envelope
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  routing_key text NOT NULL,
  payload     jsonb NOT NULL,                       -- the whole envelope
  traceparent text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  topic       text,                                 -- Kafka topic, or empty for RabbitMQ
  key         text                                  -- Kafka key
);
CREATE INDEX outbox_unsent ON outbox (seq) WHERE sent_at IS NULL;

CREATE TABLE processed_messages (
  id           uuid PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);
```

`topic` et `key` arrivent en M4. Pour un message Kafka, `routing_key` contient son `type`. Il n'y a pas de purge au départ : les lignes envoyées aident à comprendre ce qui s'est passé, et le volume reste faible, sauf dans `catalog`, où chaque import ajoute une ligne par produit.

## catalog (M1)

```sql
CREATE TABLE products (
  id          uuid PRIMARY KEY,
  sku         text NOT NULL UNIQUE,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_cents bigint NOT NULL CHECK (price_cents > 0),
  image_url   text NOT NULL,
  category    text NOT NULL,
  sale_mode   text NOT NULL CHECK (sale_mode IN ('direct', 'auction', 'hidden')),
  attributes  jsonb NOT NULL DEFAULT '{}',
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX products_category ON products (category);

CREATE TABLE categories (      -- M7, seulement celles qui ont un logo
  name     text PRIMARY KEY,   -- products.category
  logo_url text NOT NULL
);
```

`catalog` a une table `outbox` depuis M4.

## order (M2)

```sql
CREATE TABLE orders (
  id              uuid PRIMARY KEY,
  user_id         text NOT NULL,
  user_email      text NOT NULL,
  status          text NOT NULL CHECK (status IN ('PENDING', 'RESERVED', 'CONFIRMED', 'CANCELLED')),
  cancel_reason   text,
  payment_method  text NOT NULL,
  total_cents     bigint NOT NULL,
  idempotency_key text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);

CREATE TABLE order_lines (
  order_id         uuid NOT NULL REFERENCES orders (id),
  product_id       uuid NOT NULL,
  name             text NOT NULL,
  image_url        text NOT NULL,
  category         text NOT NULL DEFAULT '',  -- M4
  unit_price_cents bigint NOT NULL,
  quantity         integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_id, product_id)
);
```

`category` est copiée depuis `catalog` à la création, comme le nom et le prix. `collection` en a besoin pour la progression par extension, et ne doit rappeler aucun service. Elle est vide pour les commandes antérieures à M4.

## inventory (M2)

```sql
CREATE TABLE stock (
  product_id uuid PRIMARY KEY,
  available  integer NOT NULL CHECK (available >= 0),
  reserved   integer NOT NULL DEFAULT 0 CHECK (reserved >= 0)
);

CREATE TABLE reservations (
  order_id   uuid NOT NULL,
  product_id uuid NOT NULL REFERENCES stock (product_id),
  quantity   integer NOT NULL CHECK (quantity > 0),
  status     text NOT NULL CHECK (status IN ('RESERVED', 'CONFIRMED', 'RELEASED')),
  PRIMARY KEY (order_id, product_id)
);
```

Les contraintes `CHECK` sont le dernier rempart : même avec un bug dans le service, le stock ne devient jamais négatif.

## payment (M2)

```sql
CREATE TABLE payments (
  id           uuid PRIMARY KEY,
  order_id     uuid NOT NULL UNIQUE,
  amount_cents bigint NOT NULL,
  status       text NOT NULL CHECK (status IN ('SUCCEEDED', 'FAILED')),
  reason       text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
```

## notification (M3)

Seulement `processed_messages`. Les emails envoyés ne sont pas gardés.

## collection (M4)

```sql
CREATE TABLE owned_products (
  user_id    text NOT NULL,
  product_id uuid NOT NULL,
  name       text NOT NULL,
  image_url  text NOT NULL,
  category   text NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (user_id, product_id)
);
```

Un second achat du même produit ajoute à `quantity`. Un message lu deux fois compterait donc double : `processed_messages` est indispensable ici.

```sql
CREATE TABLE added_products ( ... );  -- M7, mêmes colonnes que owned_products
```

`added_products` garde les cartes ajoutées à la main ([ADR 0019](../adr/0019-cartes-ajoutees-a-la-main.md)). Kafka ne les connaît pas : cette table ne se vide jamais pour une relecture. La vue `all_products` réunit les deux tables, avec les quantités `bought` et `added`.

## analytics (M4)

```sql
CREATE TABLE orders (
  id          uuid PRIMARY KEY,
  status      text NOT NULL CHECK (status IN ('CREATED', 'CONFIRMED', 'CANCELLED')),
  total_cents bigint NOT NULL
);

-- Only for the confirmed orders.
CREATE TABLE sales (
  order_id         uuid NOT NULL REFERENCES orders (id),
  product_id       uuid NOT NULL,
  name             text NOT NULL,
  unit_price_cents bigint NOT NULL,
  quantity         integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_id, product_id)
);
CREATE INDEX sales_product ON sales (product_id);
```

Deux produits achetés ensemble ont le même `order_id` dans `sales`. Les recommandations sont donc une requête, sans table de plus.

## auction (M5)

```sql
CREATE TABLE auctions (
  id              uuid PRIMARY KEY,
  product_id      uuid NOT NULL,
  name            text NOT NULL,
  image_url       text NOT NULL,
  category        text NOT NULL,
  status          text NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
  start_cents     bigint NOT NULL CHECK (start_cents > 0),
  best_cents      bigint CHECK (best_cents >= start_cents),  -- empty without any offer
  best_user_id    text,
  best_user_email text,
  ends_at         timestamptz NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
-- One open auction for each product.
CREATE UNIQUE INDEX auctions_open ON auctions (product_id) WHERE status = 'OPEN';

-- Rows are added, never changed.
CREATE TABLE bids (
  id           uuid PRIMARY KEY,
  auction_id   uuid NOT NULL REFERENCES auctions (id),
  user_id      text NOT NULL,
  amount_cents bigint NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (auction_id, amount_cents)
);
```

La meilleure offre est recopiée dans `auctions` : c'est cette ligne que PostgreSQL verrouille quand deux offres arrivent ensemble ([ADR 0016](../adr/0016-encheres.md)). `auction` a une table `outbox`, mais pas `processed_messages` : il ne consomme aucun message.

## cart (M3)

`cart` utilise Redis : une clé `cart:<user_id>` par panier, de type hash (`product_id` et quantité), avec une expiration de 7 jours renouvelée à chaque modification.
