package main

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

// confirmedOrder is the data of order.confirmed that this service needs.
type confirmedOrder struct {
	OrderID uuid.UUID `json:"order_id"`
	UserID  string    `json:"user_id"`
	Lines   []product `json:"lines"`
}

// handleEvent adds the products of a confirmed order to those of its user.
func handleEvent(ctx context.Context, pool *pgxpool.Pool, message kit.Message) error {
	switch message.Type {
	case "order.confirmed":
	case "order.created", "order.cancelled":
		return nil // the topic is shared: these are for analytics
	default:
		return fmt.Errorf("%w: unknown type %s", kit.ErrUnreadable, message.Type)
	}
	var order confirmedOrder
	if err := kit.ReadData(message, &order); err != nil {
		return err
	}
	if order.OrderID == uuid.Nil || order.UserID == "" || len(order.Lines) == 0 {
		return fmt.Errorf("%w: order_id, user_id or lines are missing", kit.ErrUnreadable)
	}
	for _, line := range order.Lines {
		if line.ProductID == uuid.Nil || line.Quantity <= 0 {
			return fmt.Errorf("%w: invalid line %+v", kit.ErrUnreadable, line)
		}
	}
	kit.SetTraceAttribute(ctx, "order.id", order.OrderID.String())

	err := kit.HandleOnce(ctx, pool, message, func(tx pgx.Tx) error {
		for _, line := range order.Lines {
			if err := addProduct(ctx, tx, order.UserID, line); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return fmt.Errorf("order %s: %w", order.OrderID, err)
	}
	return nil
}
