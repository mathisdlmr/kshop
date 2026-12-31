#!/usr/bin/env bash
# Creates the Kafka topics. Run once after the first "docker compose up", again without harm.
# docs/specs/02-messages.md explains the settings. On the cluster, Strimzi creates the topics.
set -euo pipefail
cd "$(dirname "$0")/../.."

create() {
  docker compose exec -T kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 \
    --create --if-not-exists --topic "$1" --partitions "$2" --config "$3"
}

create catalog.events 3 cleanup.policy=compact # keeps the last message of each product
create orders.events 1 retention.ms=-1         # keeps everything
