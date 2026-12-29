"""Counts the orders and their sales, from the events of Kafka."""

import logging
from uuid import UUID

import psycopg
from opentelemetry import trace

import store
from reader import Unreadable

log = logging.getLogger("consumer")

# Something is missing or has the wrong type, or PostgreSQL refuses a value.
UNREADABLE = (
    KeyError,
    TypeError,
    ValueError,
    OverflowError,
    psycopg.DataError,
    psycopg.IntegrityError,
)


def handle_event(pool, message):
    try:
        order_id = UUID(str(message["data"]["order_id"]))
        trace.get_current_span().set_attribute("order.id", str(order_id))
        # One transaction: it is committed at the end of the block, or undone by an exception.
        with pool.connection() as connection:
            if store.mark_handled(connection, message["id"]):
                apply(connection, message["type"], order_id, message["data"])
            else:
                log.info("message already handled", extra={"message_id": message["id"]})
    except UNREADABLE as error:
        raise Unreadable(f"{message['type']}: {error!r}") from error


def apply(connection, event, order_id, data):
    match event:
        case "order.created":
            store.add_order(connection, order_id, int(data["total_cents"]))
            return
        case "order.confirmed":
            known = store.set_status(connection, order_id, "CONFIRMED")
        case "order.cancelled":
            known = store.set_status(connection, order_id, "CANCELLED")
        case _:
            raise ValueError("unknown type")
    if not known:
        # Its order.created was never sent to Kafka: the order is older than M4.
        log.warning("order not counted: unknown", extra={"order_id": str(order_id)})
    elif event == "order.confirmed":
        for line in data["lines"]:
            store.add_sale(
                connection,
                order_id,
                UUID(str(line["product_id"])),
                str(line["name"]),
                int(line["unit_price_cents"]),
                int(line["quantity"]),
            )
