package kit

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ReadData reads the data of a message into a struct.
func ReadData(message Message, data any) error {
	if err := json.Unmarshal(message.Data, data); err != nil {
		return fmt.Errorf("%w: data of %s: %w", ErrUnreadable, message.Type, err)
	}
	return nil
}

// HandleOnce runs handle in a transaction, unless this message was already dealt with: RabbitMQ and
// Kafka can deliver it twice. If handle fails, nothing is kept and the message can be tried again.
func HandleOnce(ctx context.Context, pool *pgxpool.Pool, message Message, handle func(pgx.Tx) error) error {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin: %w", err)
	}
	defer tx.Rollback(ctx) // does nothing after Commit

	result, err := tx.Exec(ctx, `INSERT INTO processed_messages (id) VALUES ($1) ON CONFLICT DO NOTHING`, message.ID)
	if err != nil {
		return fmt.Errorf("record message: %w", err)
	}
	if result.RowsAffected() == 0 {
		Log(ctx).Info("message already handled", "message_id", message.ID, "type", message.Type)
		return nil
	}
	if err := handle(tx); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit: %w", err)
	}
	return nil
}

// Send writes a message to the outbox. It leaves only if the transaction is committed: outbox-relay
// then publishes it (docs/specs/02-messages.md).
func Send(ctx context.Context, tx pgx.Tx, messageType string, data any) error {
	id, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("create message id: %w", err)
	}
	dataJSON, err := json.Marshal(data)
	if err != nil {
		return fmt.Errorf("write %s: %w", messageType, err)
	}
	message := Message{ID: id.String(), Type: messageType, Version: 1, OccurredAt: time.Now().UTC(), Data: dataJSON}
	_, err = tx.Exec(ctx, `INSERT INTO outbox (id, routing_key, payload, traceparent) VALUES ($1, $2, $3, $4)`,
		id, messageType, message, traceparent(ctx))
	if err != nil {
		return fmt.Errorf("send %s: %w", messageType, err)
	}
	return nil
}
