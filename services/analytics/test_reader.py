"""The reader, with a real Kafka."""

import json
import logging
import socket
from threading import Event
from uuid import uuid4

import pytest
from confluent_kafka import Producer
from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider
from testcontainers.core.container import DockerContainer
from testcontainers.core.wait_strategies import LogMessageWaitStrategy

import reader


@pytest.fixture
def broker():
    # Kafka tells its clients which address to use: the port must be known before the start.
    with socket.create_server(("127.0.0.1", 0)) as free:
        port = free.getsockname()[1]
    settings = {
        "KAFKA_NODE_ID": "1",
        "KAFKA_PROCESS_ROLES": "broker,controller",
        "KAFKA_CONTROLLER_QUORUM_VOTERS": "1@localhost:9093",
        "KAFKA_CONTROLLER_LISTENER_NAMES": "CONTROLLER",
        "KAFKA_LISTENERS": "PLAINTEXT://:9092,CONTROLLER://localhost:9093",
        "KAFKA_ADVERTISED_LISTENERS": f"PLAINTEXT://localhost:{port}",
        "KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR": "1",
        "KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS": "0",
    }
    container = DockerContainer("apache/kafka:4.4.0").with_bind_ports(9092, port)
    for name, value in settings.items():
        container.with_env(name, value)
    with container.waiting_for(LogMessageWaitStrategy("Kafka Server started")):
        yield f"localhost:{port}"


def send(broker, *bodies, headers=None):
    producer = Producer({"bootstrap.servers": broker})
    for body in bodies:
        producer.produce("events", body, headers=headers)
    assert producer.flush(20) == 0


def message(name):
    return json.dumps({"id": str(uuid4()), "type": name})


def test_order_retry_and_position(broker, monkeypatch, caplog):
    monkeypatch.setattr(reader, "RETRY_SECONDS", 1)
    trace.set_tracer_provider(TracerProvider())
    trace_id = "0af7651916cd43dd8448eb211c80319c"
    send(
        broker,
        *("not JSON", '{"type":"no id"}', message("a"), message("refused"), message("b")),
        headers={"traceparent": f"00-{trace_id}-b7ad6b7169203331-01"},
    )

    def read(last):
        """Returns the messages given to the service, up to this one."""
        seen, stop = [], Event()

        def handle(message):
            seen.append(message["type"])
            span = trace.get_current_span().get_span_context()
            assert trace.format_trace_id(span.trace_id) == trace_id
            if message["type"] == last:
                stop.set()
            if message["type"] == "refused":
                raise reader.Unreadable("refused")
            if seen == ["a"]:
                raise ConnectionError("the database is down")

        reader.read_topic(broker, "test", "events", handle, stop)
        return seen

    # "a" is tried again before the next ones, the unreadable messages are skipped.
    assert read(last="b") == ["a", "a", "refused", "b"]
    levels = [record.levelno for record in caplog.records if record.name == "reader"]
    assert levels.count(logging.ERROR) == 3
    assert levels.count(logging.WARNING) == 1

    # After a restart, the reader goes on from where it was.
    send(broker, message("c"), headers={"traceparent": f"00-{trace_id}-b7ad6b7169203331-01"})
    assert read(last="c") == ["c"]


def test_a_failed_message_is_not_committed_when_the_service_stops(broker, monkeypatch):
    monkeypatch.setattr(reader, "RETRY_SECONDS", 1)
    send(broker, message("a"), headers=[("traceparent", b"\xff"), ("other", None)])  # ignored
    seen, stop = [], Event()

    def fail(message):
        seen.append(message["type"])
        stop.set()
        raise ConnectionError("the database is down")

    reader.read_topic(broker, "test", "events", fail, stop)

    def succeed(message):
        seen.append(message["type"])
        stop.set()

    stop.clear()
    reader.read_topic(broker, "test", "events", succeed, stop)
    assert seen == ["a", "a"]
