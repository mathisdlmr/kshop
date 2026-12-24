package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/postgres"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	paymentv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/payment/v1"
	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

const testSlowPayment = 300 * time.Millisecond

var pool *pgxpool.Pool

// One real PostgreSQL for all the tests. Each test uses its own orders.
func TestMain(m *testing.M) {
	container, err := startDatabase(context.Background())
	if err != nil {
		fmt.Println("start PostgreSQL:", err)
		os.Exit(1)
	}
	code := m.Run()
	testcontainers.TerminateContainer(container)
	os.Exit(code)
}

func startDatabase(ctx context.Context) (testcontainers.Container, error) {
	container, err := postgres.Run(ctx, "postgres:18", postgres.BasicWaitStrategies())
	if err != nil {
		return container, err
	}
	url, err := container.ConnectionString(ctx, "sslmode=disable")
	if err != nil {
		return container, err
	}
	if err := migrate(ctx, url); err != nil {
		return container, err
	}
	pool, err = pgxpool.New(ctx, url)
	return container, err
}

func handle(ctx context.Context, message kit.Message) error {
	return charger{pool: pool, slowPayment: testSlowPayment}.handleMessage(ctx, message)
}

func readExample(t *testing.T, messageType string) (example kit.Message) {
	t.Helper()
	body, err := os.ReadFile("../../contracts/events/" + messageType + ".json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(body, &example); err != nil {
		t.Fatal(err)
	}
	return example
}

// newCharge starts from the example shared with order, and changes some fields.
func newCharge(t *testing.T, changes map[string]any) kit.Message {
	t.Helper()
	message := readExample(t, "payment.charge")
	message.ID = uuid.NewString()
	message.Data = change(t, message.Data, changes)
	return message
}

func change(t *testing.T, data json.RawMessage, changes map[string]any) json.RawMessage {
	t.Helper()
	fields := map[string]any{}
	if err := json.Unmarshal(data, &fields); err != nil {
		t.Fatal(err)
	}
	for name, value := range changes {
		fields[name] = value
	}
	changed, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	return changed
}

func getPaymentOf(orderID string) (*paymentv1.Payment, error) {
	response, err := (&grpcServer{pool: pool}).GetPayment(context.Background(), &paymentv1.GetPaymentRequest{OrderId: orderID})
	return response.GetPayment(), err
}

// answers returns the messages written to the outbox for an order.
func answers(t *testing.T, orderID string) (messages []kit.Message) {
	t.Helper()
	err := pool.QueryRow(t.Context(), `
		SELECT coalesce(jsonb_agg(payload ORDER BY seq), '[]') FROM outbox
		WHERE payload->'data'->>'order_id' = $1`, orderID).Scan(&messages)
	if err != nil {
		t.Fatal(err)
	}
	return messages
}

func TestCharge(t *testing.T) {
	for _, test := range []struct {
		method, answer, reason string
		status                 paymentv1.PaymentStatus
		wait                   time.Duration
	}{
		{"test_success", "payment.succeeded", "", paymentv1.PaymentStatus_PAYMENT_STATUS_SUCCEEDED, 0},
		{"test_slow", "payment.succeeded", "", paymentv1.PaymentStatus_PAYMENT_STATUS_SUCCEEDED, testSlowPayment},
		{"test_declined", "payment.failed", "card_declined", paymentv1.PaymentStatus_PAYMENT_STATUS_FAILED, 0},
	} {
		t.Run(test.method, func(t *testing.T) {
			orderID := uuid.NewString()
			message := newCharge(t, map[string]any{"order_id": orderID, "payment_method": test.method})
			begin := time.Now()
			if err := handle(t.Context(), message); err != nil {
				t.Fatal(err)
			}
			if waited := time.Since(begin); waited < test.wait {
				t.Errorf("answered after %s, want at least %s", waited, test.wait)
			}
			// RabbitMQ can deliver the same message twice.
			if err := handle(t.Context(), message); err != nil {
				t.Fatal(err)
			}

			payment, err := getPaymentOf(orderID)
			if err != nil {
				t.Fatal(err)
			}
			if payment.Status != test.status || payment.Reason != test.reason || payment.AmountCents != 150 || payment.OrderId != orderID || time.Since(payment.CreatedAt.AsTime()) > time.Minute {
				t.Errorf("got %v", payment)
			}

			got := answers(t, orderID)
			if len(got) != 1 || got[0].Type != test.answer || got[0].Version != 1 {
				t.Fatalf("got %+v, want one %s", got, test.answer)
			}
			// Same fields as the example shared with order.
			want := change(t, readExample(t, test.answer).Data, map[string]any{"order_id": orderID, "payment_id": payment.Id})
			if data := change(t, got[0].Data, nil); string(data) != string(want) {
				t.Errorf("got %s, want %s", data, want)
			}
		})
	}
}

func TestOrderIsNeverChargedTwice(t *testing.T) {
	orderID := uuid.NewString()
	if err := handle(t.Context(), newCharge(t, map[string]any{"order_id": orderID})); err != nil {
		t.Fatal(err)
	}
	// Another message for the same order, not a second delivery.
	err := handle(t.Context(), newCharge(t, map[string]any{"order_id": orderID}))
	if err == nil || errors.Is(err, kit.ErrUnreadable) {
		t.Errorf("got %v, want an error that can be retried", err)
	}
	if got := answers(t, orderID); len(got) != 1 {
		t.Errorf("%d answers, want 1", len(got))
	}
}

func TestSlowPaymentCanBeInterrupted(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), testSlowPayment/10)
	defer cancel()
	orderID := uuid.NewString()
	err := handle(ctx, newCharge(t, map[string]any{"order_id": orderID, "payment_method": "test_slow"}))
	if !errors.Is(err, context.DeadlineExceeded) || errors.Is(err, kit.ErrUnreadable) {
		t.Errorf("got %v, want an error that can be retried", err)
	}
	if got := answers(t, orderID); len(got) != 0 {
		t.Errorf("got %+v, want no answer", got)
	}
}

func TestUnreadableMessages(t *testing.T) {
	for name, changes := range map[string]map[string]any{
		"unknown method": {"payment_method": "gold"},
		"no order":       {"order_id": uuid.Nil},
		"not a UUID":     {"order_id": "abc"},
		"free":           {"amount_cents": 0},
	} {
		if err := handle(t.Context(), newCharge(t, changes)); !errors.Is(err, kit.ErrUnreadable) {
			t.Errorf("%s: got %v, want ErrUnreadable", name, err)
		}
	}
}

func TestGetPaymentErrors(t *testing.T) {
	for orderID, want := range map[string]codes.Code{
		"abc":            codes.InvalidArgument,
		uuid.NewString(): codes.NotFound,
	} {
		if _, err := getPaymentOf(orderID); status.Code(err) != want {
			t.Errorf("%s: got %v, want %s", orderID, err, want)
		}
	}
}
