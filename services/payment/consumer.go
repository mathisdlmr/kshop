package main

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

// chargeRequest is the data of payment.charge.
type chargeRequest struct {
	OrderID       uuid.UUID `json:"order_id"`
	AmountCents   int64     `json:"amount_cents"`
	PaymentMethod string    `json:"payment_method"`
}

type succeededData struct {
	OrderID   uuid.UUID `json:"order_id"`
	PaymentID uuid.UUID `json:"payment_id"`
}

type failedData struct {
	OrderID   uuid.UUID `json:"order_id"`
	PaymentID uuid.UUID `json:"payment_id"`
	Reason    string    `json:"reason"`
}

type charger struct {
	pool        *pgxpool.Pool
	slowPayment time.Duration
}

// handleMessage accepts or refuses a payment. The payment method alone decides, see
// docs/specs/03-commande.md.
func (c charger) handleMessage(ctx context.Context, message kit.Message) error {
	var request chargeRequest
	if err := kit.ReadData(message, &request); err != nil {
		return err
	}
	if message.Type != "payment.charge" {
		return fmt.Errorf("%w: unknown type %s", kit.ErrUnreadable, message.Type)
	}
	if request.OrderID == uuid.Nil || request.AmountCents <= 0 {
		return fmt.Errorf("%w: order_id or amount_cents is invalid: %+v", kit.ErrUnreadable, request)
	}

	kit.SetTraceAttribute(ctx, "order.id", request.OrderID.String())

	var refusal string // empty: accepted
	switch request.PaymentMethod {
	case "test_success":
	case "test_declined":
		refusal = "card_declined"
	case "test_slow":
		// Before the transaction, so as not to keep a database connection for nothing.
		time.Sleep(c.slowPayment)
	default:
		return fmt.Errorf("%w: order %s: unknown payment method %q", kit.ErrUnreadable, request.OrderID, request.PaymentMethod)
	}

	err := kit.HandleOnce(ctx, c.pool, message, func(tx pgx.Tx) error {
		return charge(ctx, tx, message.ID, request, refusal)
	})
	if err != nil {
		return fmt.Errorf("order %s: %w", request.OrderID, err)
	}
	return nil
}

// charge records the payment and answers order.
func charge(ctx context.Context, tx pgx.Tx, messageID string, request chargeRequest, refusal string) error {
	paymentID, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("create payment id: %w", err)
	}
	if err := insertPayment(ctx, tx, paymentID, request, refusal); err != nil {
		return err
	}
	// These logs come just before the commit. If it fails, the message is tried again and logs again.
	log := kit.Log(ctx).With("message_id", messageID, "order_id", request.OrderID, "payment_id", paymentID)
	if refusal != "" {
		log.Warn("payment refused", "reason", refusal)
		return kit.Send(ctx, tx, "payment.failed", failedData{request.OrderID, paymentID, refusal})
	}
	log.Info("payment accepted")
	return kit.Send(ctx, tx, "payment.succeeded", succeededData{request.OrderID, paymentID})
}
