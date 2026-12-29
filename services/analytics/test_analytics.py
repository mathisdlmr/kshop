"""The events and the calls, with a real PostgreSQL."""

import json
import socket
from pathlib import Path
from uuid import uuid4

import grpc
import pytest
from kshop.analytics.v1 import analytics_pb2 as pb
from kshop.analytics.v1 import analytics_pb2_grpc as pb_grpc
from testcontainers.community.postgres import PostgresContainer

from consumer import handle_event
from grpc_server import serve_grpc
from main import migrate, open_pool
from reader import Unreadable

EVENTS = Path(__file__).parents[2] / "contracts/events"


@pytest.fixture(scope="module")
def database():
    with PostgresContainer("postgres:18", driver=None) as postgres:
        url = postgres.get_connection_url()
        migrate(url)
        migrate(url)  # nothing left to do
        with open_pool(url) as pool:
            yield pool


@pytest.fixture
def pool(database):
    with database.connection() as connection:
        connection.execute("TRUNCATE orders, sales, processed_messages")
    return database


@pytest.fixture
def client(pool):
    with socket.create_server(("127.0.0.1", 0)) as free:
        port = free.getsockname()[1]
    server = serve_grpc(port, pool)
    with grpc.insecure_channel(f"127.0.0.1:{port}") as channel:
        yield pb_grpc.AnalyticsServiceStub(channel)
    server.stop(None)


def event(name, order_id, **data):
    """An example shared with order, for another order."""
    message = json.loads((EVENTS / f"{name}.json").read_text())
    return message | {
        "id": str(uuid4()),
        "data": message["data"] | {"order_id": order_id} | data,
    }


def line(product_id, quantity=1, name="Card", unit_price_cents=50):
    return {
        "product_id": product_id,
        "name": name,
        "unit_price_cents": unit_price_cents,
        "quantity": quantity,
    }


def buy(pool, *lines, order_id=None):
    order_id = order_id or str(uuid4())
    total_cents = sum(line["quantity"] * line["unit_price_cents"] for line in lines)
    for name in ("order.created", "order.confirmed"):
        handle_event(pool, event(name, order_id, total_cents=total_cents, lines=lines))


def test_no_order(client):
    assert client.GetSalesStats(pb.GetSalesStatsRequest()) == pb.GetSalesStatsResponse()


def test_only_the_confirmed_orders_are_sales(pool, client):
    confirmed, cancelled, waiting = (str(uuid4()) for _ in range(3))
    for order_id in (confirmed, cancelled, waiting):
        handle_event(pool, event("order.created", order_id))
    handle_event(pool, event("order.confirmed", confirmed))
    handle_event(pool, event("order.cancelled", cancelled))

    stats = client.GetSalesStats(pb.GetSalesStatsRequest())
    assert (stats.created_orders, stats.confirmed_orders, stats.cancelled_orders) == (3, 1, 1)
    assert stats.revenue_cents == 150
    assert [(p.name, p.quantity, p.revenue_cents) for p in stats.top_products] == [
        ("First card", 2, 100),
        ("Second card", 1, 50),
    ]


def test_the_same_event_twice_counts_once(pool, client):
    order_id = str(uuid4())
    for name in ("order.created", "order.confirmed"):
        message = event(name, order_id)
        handle_event(pool, message)
        handle_event(pool, message)
    stats = client.GetSalesStats(pb.GetSalesStatsRequest())
    assert (stats.created_orders, stats.revenue_cents) == (1, 150)
    assert stats.top_products[0].quantity == 2


def test_top_products(pool, client):
    products = [str(uuid4()) for _ in range(11)]
    for quantity, product_id in enumerate(products, start=1):
        buy(pool, line(product_id, quantity))
    # A later order, with another name and price.
    later = f"ffffffff{str(uuid4())[8:]}"
    buy(pool, line(products[0], 20, name="New name", unit_price_cents=100), order_id=later)

    top = client.GetSalesStats(pb.GetSalesStatsRequest()).top_products
    assert [p.product_id for p in top] == [products[0], *reversed(products[2:])]
    assert (top[0].name, top[0].quantity, top[0].revenue_cents) == ("New name", 21, 2050)


def test_recommendations(pool, client):
    card, often, *others, alone = sorted(str(uuid4()) for _ in range(8))
    buy(pool, line(card), line(others[-1]), line(often))
    buy(pool, line(card), line(often))
    buy(pool, line(card), *(line(product_id) for product_id in others))
    buy(pool, line(alone, 9))

    def ask(product_id):
        request = pb.GetRecommendationsRequest(product_id=product_id)
        return list(client.GetRecommendations(request).product_ids)

    # The two products bought twice with it come first, then the others.
    assert ask(card) == [often, others[-1], *others[:2]]
    assert ask(alone) == []
    assert ask(str(uuid4())) == []
    with pytest.raises(grpc.RpcError) as refused:
        ask("card")
    assert refused.value.code() == grpc.StatusCode.INVALID_ARGUMENT


def test_an_order_older_than_kafka_is_not_counted(pool, client):
    handle_event(pool, event("order.confirmed", str(uuid4())))
    handle_event(pool, event("order.cancelled", str(uuid4())))
    assert client.GetSalesStats(pb.GetSalesStatsRequest()) == pb.GetSalesStatsResponse()


@pytest.mark.parametrize(
    ("name", "data"),
    [
        ("order.lost", {}),
        ("order.created", {"order_id": "1"}),
        ("order.created", {"total_cents": None}),
        ("order.created", {"total_cents": 2**63}),
        ("order.created", {"total_cents": float("inf")}),
        ("order.confirmed", {"lines": None}),
        ("order.confirmed", {"lines": [{}]}),
        ("order.confirmed", {"lines": [line("1")]}),
        ("order.confirmed", {"lines": [line(str(uuid4()), quantity=0)]}),
        ("order.confirmed", {"lines": [line(str(uuid4()), name="\0")]}),
    ],
)
def test_unreadable_events(pool, client, name, data):
    order_id = str(uuid4())
    handle_event(pool, event("order.created", order_id))
    before = client.GetSalesStats(pb.GetSalesStatsRequest())
    message = event("order.created", order_id) | {"type": name}
    message["data"] |= data
    with pytest.raises(Unreadable):
        handle_event(pool, message)
    # Nothing is kept, not even the first half of the change.
    assert client.GetSalesStats(pb.GetSalesStatsRequest()) == before
