#!/usr/bin/env bash
# Creates the Kafka topics. Run once after the first "docker compose up", again without harm.
# docs/specs/02-messages.md explains the settings. On the cluster, Strimzi creates the topics.
set -euo pipefail
cd "$(dirname "$0")/../.."

create() {
  docker compose exec -T kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 \
    --create --if-not-exists --partitions 1 --topic "$1" --config "$2"
}

create catalog.events cleanup.policy=compact # keeps the last message of each product
create orders.events retention.ms=-1         # keeps everything
