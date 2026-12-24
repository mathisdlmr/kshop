-- +goose Up
CREATE TABLE reservations (
  order_id   uuid NOT NULL,
  product_id uuid NOT NULL REFERENCES stock (product_id),
  quantity   integer NOT NULL CHECK (quantity > 0),
  status     text NOT NULL CHECK (status IN ('RESERVED', 'CONFIRMED', 'RELEASED')),
  PRIMARY KEY (order_id, product_id)
);

CREATE TABLE outbox (
  id          uuid PRIMARY KEY, -- same id as in the envelope
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  routing_key text NOT NULL,
  payload     jsonb NOT NULL, -- the whole envelope
  traceparent text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz
);
CREATE INDEX outbox_unsent ON outbox (seq) WHERE sent_at IS NULL;

CREATE TABLE processed_messages (
  id           uuid PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);
