package main

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

var messageTypes = []string{"inventory.reserve", "inventory.confirm", "inventory.release"}

// stockRequest is the data of the three messages. Only inventory.reserve has lines.
type stockRequest struct {
	OrderID uuid.UUID   `json:"order_id"`
	Lines   []orderLine `json:"lines"`
}

type orderLine struct {
	ProductID uuid.UUID `json:"product_id"`
	Quantity  int32     `json:"quantity"`
}

type reservedData struct {
	OrderID uuid.UUID `json:"order_id"`
}

type rejectedData struct {
	OrderID uuid.UUID `json:"order_id"`
	Reason  string    `json:"reason"`
}

// handleMessage changes the stock for an order, as described in docs/specs/03-commande.md.
func handleMessage(ctx context.Context, pool *pgxpool.Pool, message kit.Message) error {
	var request stockRequest
	if err := kit.ReadData(message, &request); err != nil {
		return err
	}
	if request.OrderID == uuid.Nil {
		return fmt.Errorf("%w: order_id is missing", kit.ErrUnreadable)
	}
	// These logs come just before the commit. If it fails, the message is tried again and logs again.
	kit.SetTraceAttribute(ctx, "order.id", request.OrderID.String())
	log := kit.Log(ctx).With("message_id", message.ID, "order_id", request.OrderID)

	err := kit.HandleOnce(ctx, pool, message, func(tx pgx.Tx) error {
		switch message.Type {
		case "inventory.reserve":
			return handleReserve(ctx, tx, log, request)
		case "inventory.confirm":
			return handleClose(ctx, tx, log, request.OrderID, confirmed)
		case "inventory.release":
			return handleClose(ctx, tx, log, request.OrderID, released)
		default:
			return fmt.Errorf("%w: unknown type %s", kit.ErrUnreadable, message.Type)
		}
	})
	if err != nil {
		return fmt.Errorf("order %s: %w", request.OrderID, err)
	}
	return nil
}

func handleReserve(ctx context.Context, tx pgx.Tx, log *slog.Logger, request stockRequest) error {
	if len(request.Lines) == 0 {
		return fmt.Errorf("%w: no lines", kit.ErrUnreadable)
	}
	for _, line := range request.Lines {
		if line.ProductID == uuid.Nil || line.Quantity <= 0 {
			return fmt.Errorf("%w: invalid line %+v", kit.ErrUnreadable, line)
		}
	}
	enough, err := reserve(ctx, tx, request.OrderID, request.Lines)
	if err != nil {
		return err
	}
	if !enough {
		log.Warn("order rejected: out of stock")
		return kit.Send(ctx, tx, "inventory.rejected", rejectedData{request.OrderID, "out_of_stock"})
	}
	log.Info("stock reserved")
	return kit.Send(ctx, tx, "inventory.reserved", reservedData{request.OrderID})
}

// handleClose ends the reservations of an order: sold (confirmed) or back for sale (released).
func handleClose(ctx context.Context, tx pgx.Tx, log *slog.Logger, orderID uuid.UUID, status string) error {
	count, err := closeReservations(ctx, tx, orderID, status)
	if err != nil {
		return err
	}
	if count == 0 {
		log.Warn("nothing is reserved for this order", "wanted", status)
		return nil
	}
	log.Info("reservations closed", "status", status)
	return nil
}
