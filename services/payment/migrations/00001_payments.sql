-- +goose Up
CREATE TABLE payments (
  id           uuid PRIMARY KEY,
  order_id     uuid NOT NULL UNIQUE,
  amount_cents bigint NOT NULL,
  status       text NOT NULL CHECK (status IN ('SUCCEEDED', 'FAILED')),
  reason       text,
  created_at   timestamptz NOT NULL DEFAULT now()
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
