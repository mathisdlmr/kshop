-- +goose Up
-- Empty for a message that goes to RabbitMQ (docs/specs/04-donnees.md).
ALTER TABLE outbox ADD COLUMN topic text, ADD COLUMN key text;
