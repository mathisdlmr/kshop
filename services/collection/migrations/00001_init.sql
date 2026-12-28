-- +goose Up
CREATE TABLE owned_products (
  user_id    text NOT NULL,
  product_id uuid NOT NULL,
  name       text NOT NULL,
  image_url  text NOT NULL,
  category   text NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (user_id, product_id)
);

CREATE TABLE processed_messages (
  id           uuid PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);
