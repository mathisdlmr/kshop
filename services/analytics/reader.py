"""Reads a Kafka topic that has one partition, like packages/go-kit/kafka.go (ADR 0015)."""

import json
import logging
from uuid import UUID

from confluent_kafka import Consumer, KafkaException
from opentelemetry import propagate, trace

RETRY_SECONDS = 5

log = logging.getLogger("reader")
tracer = trace.get_tracer("kshop")


class Unreadable(Exception):
    """A message that no retry can fix."""


def read_topic(broker, group, topic, handle, stop):
    """Gives each message to handle, one at a time, until stop is set, for example by SIGTERM.

    handle can get the same message twice. The client connects again by itself. If Kafka is down,
    saving the position waits for it, without a time limit: run this in a thread.
    """
    consumer = Consumer(
        {
            "bootstrap.servers": broker,
            "group.id": group,
            # A new group starts with the first message, not with the next one.
            "auto.offset.reset": "earliest",
            # We say ourselves that a message is dealt with, once it is.
            "enable.auto.commit": False,
            # When Kafka is down: a few lines in the logs, instead of twenty per second.
            "reconnect.backoff.ms": RETRY_SECONDS * 1000,
            "reconnect.backoff.max.ms": RETRY_SECONDS * 1000,
            "error_cb": lambda error: log.warning("Kafka: %s, trying again", error.str()),
            "log_level": 2,  # only what error_cb does not say
        },
        logger=logging.getLogger("kafka"),
    )
    consumer.subscribe([topic])
    log.info("reading messages", extra={"topic": topic})
    try:
        while not stop.is_set():
            record = consumer.poll(1)
            if record is None:
                continue
            if record.error():
                details = {"topic": topic, "error": str(record.error())}
                log.warning("not reading messages, trying again", extra=details)
                stop.wait(RETRY_SECONDS)
            elif process(record, handle, stop):
                commit(consumer, record)
    finally:
        consumer.close()  # leaves the group, so that the next start does not wait for its place


def process(record, handle, stop):
    """Tries until it succeeds: the next messages wait, so their order is kept.

    Only an unreadable message is skipped. It stays in Kafka, to be read again once the code is
    fixed. Returns False if the service stops before the end.
    """
    while True:
        parent = dict(record.headers() or []).get("traceparent") or b""
        context = propagate.extract({"traceparent": parent.decode(errors="replace")})
        details = {"topic": record.topic(), "offset": record.offset()}
        # The span belongs to the trace of the order.
        with tracer.start_as_current_span(
            "read message", context, kind=trace.SpanKind.SERVER
        ) as span:
            try:
                message = decode(record.value())
                details |= {"message_id": message["id"], "type": message["type"]}
                span.update_name(f"read {message['type']}")
                handle(message)
                return True
            except Exception as error:
                span.set_status(trace.StatusCode.ERROR, str(error))
                details["error"] = str(error)
                if isinstance(error, Unreadable):
                    log.error("message skipped: unreadable", extra=details)
                    return True
                log.warning("message failed, trying again", extra=details)
        if stop.wait(RETRY_SECONDS):
            return False  # not committed: it will be read again after the restart


def decode(body):
    try:
        message = json.loads(body)
        return message | {"id": str(UUID(message["id"])), "type": str(message["type"])}
    except (KeyError, TypeError, ValueError, AttributeError, RecursionError) as error:
        raise Unreadable(f"not a message: {error!r}") from error


def commit(consumer, record):
    try:
        consumer.commit(record, asynchronous=False)
    except KafkaException as error:
        details = {"topic": record.topic(), "offset": record.offset(), "error": str(error)}
        log.warning("position not saved, a restart would read this again", extra=details)
