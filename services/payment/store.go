package main

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// payment is a row of the table. The fields are in the order of the SELECT.
type payment struct {
	ID          uuid.UUID
	OrderID     uuid.UUID
	AmountCents int64
	Status      string
	Reason      string
	CreatedAt   time.Time
}

var errNoPayment = errors.New("no payment for this order")

// insertPayment records an accepted payment, or a refused one if there is a refusal. The table takes
// one payment per order: even two different messages cannot charge an order twice.
func insertPayment(ctx context.Context, tx pgx.Tx, id uuid.UUID, request chargeRequest, refusal string) error {
	status := "SUCCEEDED"
	if refusal != "" {
		status = "FAILED"
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO payments (id, order_id, amount_cents, status, reason)
		VALUES ($1, $2, $3, $4, nullif($5, ''))`, id, request.OrderID, request.AmountCents, status, refusal)
	if err != nil {
		return fmt.Errorf("record payment: %w", err)
	}
	return nil
}

func getPayment(ctx context.Context, pool *pgxpool.Pool, orderID uuid.UUID) (payment, error) {
	rows, _ := pool.Query(ctx, `
		SELECT id, order_id, amount_cents, status, coalesce(reason, ''), created_at
		FROM payments WHERE order_id = $1`, orderID)
	// An error of Query is also returned here.
	found, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[payment])
	if errors.Is(err, pgx.ErrNoRows) {
		return found, errNoPayment
	}
	if err != nil {
		return found, fmt.Errorf("get payment of order %s: %w", orderID, err)
	}
	return found, nil
}
