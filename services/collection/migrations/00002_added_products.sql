-- +goose Up
-- Never empty this table to read Kafka again: Kafka does not know what users added by hand.
CREATE TABLE added_products (
  user_id    text NOT NULL,
  product_id uuid NOT NULL,
  name       text NOT NULL,
  image_url  text NOT NULL,
  category   text NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (user_id, product_id)
);

-- What each user has, bought or added by hand.
CREATE VIEW all_products AS
SELECT user_id, product_id,
       coalesce(added.name, owned.name) AS name,
       coalesce(added.image_url, owned.image_url) AS image_url,
       coalesce(added.category, owned.category) AS category,
       coalesce(owned.quantity, 0) AS bought,
       coalesce(added.quantity, 0) AS added
FROM owned_products owned FULL JOIN added_products added USING (user_id, product_id);
