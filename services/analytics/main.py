"""The analytics service counts the sales, and knows which products are bought together.

Usage: python main.py [migrate]
"""

import logging
import os
import signal
import sys
import threading
from functools import partial
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg_pool import ConnectionPool

from consumer import handle_event
from grpc_server import serve_grpc
from observability import serve_health, start_logs, start_tracing
from reader import read_topic

# Same ports everywhere, see docs/specs/05-regles-de-code.md.
GRPC_PORT = 50058
HEALTH_PORT = 9058

# PostgreSQL stops a query after 2 seconds. The other limits are for when it does not answer.
DATABASE_LIMITS = {
    "connect_timeout": 5,
    "options": "-c statement_timeout=2s",
    "tcp_user_timeout": 5000,
}

log = logging.getLogger("main")


def main():
    database_url = os.environ["ANALYTICS_DATABASE_URL"]
    check_url(database_url)
    if sys.argv[1:] == ["migrate"]:
        migrate(database_url)
        return
    broker = os.environ["KAFKA_BROKER"]

    stop = threading.Event()
    for name in (signal.SIGTERM, signal.SIGINT):
        signal.signal(name, lambda *_: stop.set())

    tracing = start_tracing("analytics")
    with open_pool(database_url) as pool:
        serve_health(HEALTH_PORT, lambda: check(pool))
        server = serve_grpc(GRPC_PORT, pool)
        reader = Reader(broker, pool, stop)
        reader.start()
        stop.wait()
        # The calls and the event in progress still need the database. Docker waits for 10 seconds.
        server.stop(grace=3).wait()
        reader.join(timeout=5)
    tracing.shutdown()  # sends the last spans
    if reader.crashed:
        sys.exit(1)


class Reader(threading.Thread):
    """Reads the events in the background. If it crashes, the whole service stops."""

    def __init__(self, broker, pool, stop):
        super().__init__(daemon=True)  # Kafka does not answer: the service can stop without it
        self.broker, self.pool, self.stop, self.crashed = broker, pool, stop, False

    def run(self):
        try:
            handle = partial(handle_event, self.pool)
            read_topic(self.broker, "analytics", "orders.events", handle, self.stop)
        except Exception:
            log.exception("the reader stopped")
            self.crashed = True
            self.stop.set()


def check_url(database_url):
    try:
        conninfo_to_dict(database_url)
    except psycopg.ProgrammingError:
        # Not the original error: it contains the URL, so the password.
        raise ValueError("ANALYTICS_DATABASE_URL is not a valid URL") from None


def open_pool(database_url):
    return ConnectionPool(
        database_url,
        kwargs=DATABASE_LIMITS,
        min_size=1,
        max_size=5,
        timeout=2,
        # Replaces a connection that PostgreSQL has closed, for example by restarting.
        check=ConnectionPool.check_connection,
        open=False,  # "with" opens it
    )


def check(pool):
    with pool.connection() as connection:
        connection.execute("SELECT 1")


def migrate(database_url):
    """Applies the SQL files that the database has not seen yet, all or none."""
    limits = {"connect_timeout": 5, "options": "-c statement_timeout=60s"}
    with psycopg.connect(database_url, **limits) as connection:
        connection.execute("CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY)")
        applied = {name for (name,) in connection.execute("SELECT name FROM migrations")}
        for file in sorted((Path(__file__).parent / "migrations").glob("*.sql")):
            if file.name not in applied:
                connection.execute(file.read_text())
                connection.execute("INSERT INTO migrations VALUES (%s)", [file.name])
                log.info("migration applied", extra={"file": file.name})
    log.info("database is up to date")


if __name__ == "__main__":
    start_logs("analytics")
    try:
        main()
    except Exception:
        log.exception("the service stopped")
        sys.exit(1)
