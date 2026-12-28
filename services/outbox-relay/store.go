package main

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// store holds all the SQL of the relay.
type store struct {
	pool *pgxpool.Pool
}

// outboxRow is a message to publish. The fields are in the order of the SELECT.
type outboxRow struct {
	ID         uuid.UUID
	RoutingKey string
	Payload    []byte
	// Empty for a message written outside a trace.
	Traceparent string
	// Empty for a message that goes to RabbitMQ.
	Topic string
	Key   string
}

func (s store) unsentToRabbitMQ(ctx context.Context) ([]outboxRow, error) {
	return s.unsent(ctx, "topic IS NULL")
}

func (s store) unsentToKafka(ctx context.Context) ([]outboxRow, error) {
	return s.unsent(ctx, "topic IS NOT NULL")
}

// unsent returns the oldest messages that have not left yet. It never asks for "seq above the last
// one": two transactions can end in another order than their seq, and a message would be forgotten.
func (s store) unsent(ctx context.Context, destination string) ([]outboxRow, error) {
	rows, _ := s.pool.Query(ctx, `
		SELECT id, routing_key, payload, coalesce(traceparent, ''), coalesce(topic, ''), coalesce(key, '')
		FROM outbox WHERE sent_at IS NULL AND `+destination+` ORDER BY seq LIMIT 100`)
	// An error of Query is also returned here.
	messages, err := pgx.CollectRows(rows, pgx.RowToStructByPos[outboxRow])
	if err != nil {
		return nil, fmt.Errorf("read outbox: %w", err)
	}
	return messages, nil
}

func (s store) markSent(ctx context.Context, id uuid.UUID) error {
	if _, err := s.pool.Exec(ctx, `UPDATE outbox SET sent_at = now() WHERE id = $1`, id); err != nil {
		return fmt.Errorf("mark as sent: %w", err)
	}
	return nil
}
