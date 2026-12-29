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

CREATE TABLE processed_messages (
  id           uuid PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);
