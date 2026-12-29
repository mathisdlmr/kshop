"""All the SQL of the service."""

COUNT_ORDERS = """
    SELECT count(*) AS created,
           count(*) FILTER (WHERE status = 'CONFIRMED') AS confirmed,
           count(*) FILTER (WHERE status = 'CANCELLED') AS cancelled,
           coalesce(sum(total_cents) FILTER (WHERE status = 'CONFIRMED'), 0)::bigint AS revenue_cents
    FROM orders"""

# The ids of the orders start with the time: the greatest one has the last name of the product.
TOP_PRODUCTS = """
    SELECT product_id::text,
           (array_agg(name ORDER BY order_id DESC))[1] AS name,
           sum(quantity)::integer AS quantity,
           sum(quantity * unit_price_cents)::bigint AS revenue_cents
    FROM sales
    GROUP BY product_id
    ORDER BY quantity DESC, revenue_cents DESC, product_id
    LIMIT 10"""

# "other" is every product sold in the same order as this one.
BOUGHT_TOGETHER = """
    SELECT other.product_id::text
    FROM sales AS this JOIN sales AS other USING (order_id)
    WHERE this.product_id = %s AND other.product_id <> this.product_id
    GROUP BY other.product_id
    ORDER BY count(*) DESC, other.product_id
    LIMIT 4"""


def mark_handled(connection, message_id):
    """Returns False if this message was already dealt with: Kafka can give it twice."""
    result = connection.execute(
        "INSERT INTO processed_messages (id) VALUES (%s) ON CONFLICT DO NOTHING", [message_id]
    )
    return result.rowcount == 1


def add_order(connection, order_id, total_cents):
    connection.execute(
        "INSERT INTO orders (id, status, total_cents) VALUES (%s, 'CREATED', %s)",
        [order_id, total_cents],
    )


def set_status(connection, order_id, status):
    """Returns False if the order is unknown."""
    result = connection.execute("UPDATE orders SET status = %s WHERE id = %s", [status, order_id])
    return result.rowcount == 1


def add_sale(connection, order_id, product_id, name, unit_price_cents, quantity):
    connection.execute(
        """INSERT INTO sales (order_id, product_id, name, unit_price_cents, quantity)
           VALUES (%s, %s, %s, %s, %s)""",
        [order_id, product_id, name, unit_price_cents, quantity],
    )


def count_orders(connection):
    return connection.execute(COUNT_ORDERS).fetchone()


def top_products(connection):
    return connection.execute(TOP_PRODUCTS).fetchall()


def bought_together(connection, product_id):
    return [row[0] for row in connection.execute(BOUGHT_TOGETHER, [product_id])]
