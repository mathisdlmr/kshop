-- Empty for a message that goes to RabbitMQ (docs/specs/04-donnees.md).
ALTER TABLE "outbox" ADD COLUMN "topic" TEXT, ADD COLUMN "key" TEXT;

-- Empty for the orders made before Kafka.
ALTER TABLE "order_lines" ADD COLUMN "category" TEXT NOT NULL DEFAULT '';
