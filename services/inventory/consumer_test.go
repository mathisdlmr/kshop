package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"

	"github.com/google/uuid"

	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

// newMessage builds a message like the ones order sends.
func newMessage(messageType string, orderID uuid.UUID, lines ...orderLine) kit.Message {
	data, _ := json.Marshal(stockRequest{OrderID: orderID, Lines: lines})
	return kit.Message{ID: uuid.NewString(), Type: messageType, Version: 1, Data: data}
}

func handle(t *testing.T, message kit.Message) {
	t.Helper()
	if err := handleMessage(t.Context(), pool, message); err != nil {
		t.Fatal(err)
	}
}

// newProduct creates a product with a stock.
func newProduct(t *testing.T, available int32) uuid.UUID {
	t.Helper()
	productID := uuid.New()
	setStock(t, productID.String(), available)
	return productID
}

func expectStock(t *testing.T, productID uuid.UUID, available, reserved int32) {
	t.Helper()
	stocks, err := store{pool}.getStock(t.Context(), []uuid.UUID{productID})
	if err != nil {
		t.Fatal(err)
	}
	if stocks[0].Available != available || stocks[0].Reserved != reserved {
		t.Errorf("stock is %+v, want %d available and %d reserved", stocks[0], available, reserved)
	}
}

// expectAnswers checks the messages written to the outbox for an order.
func expectAnswers(t *testing.T, orderID uuid.UUID, want ...string) {
	t.Helper()
	var got []string
	err := pool.QueryRow(t.Context(), `
		SELECT coalesce(array_agg(routing_key ORDER BY seq), '{}') FROM outbox
		WHERE payload->'data'->>'order_id' = $1`, orderID.String()).Scan(&got)
	if err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("answers are %v, want %v", got, want)
	}
}

func TestReserveThenConfirmOrRelease(t *testing.T) {
	for _, test := range []struct {
		messageType               string
		available, otherAvailable int32
	}{
		{"inventory.confirm", 3, 0}, // sold
		{"inventory.release", 5, 1}, // for sale again
	} {
		t.Run(test.messageType, func(t *testing.T) {
			productID, other, orderID := newProduct(t, 5), newProduct(t, 1), uuid.New()
			handle(t, newMessage("inventory.reserve", orderID, orderLine{productID, 2}, orderLine{other, 1}))
			expectStock(t, productID, 3, 2)
			expectStock(t, other, 0, 1)
			expectAnswers(t, orderID, "inventory.reserved")

			handle(t, newMessage(test.messageType, orderID))
			expectStock(t, productID, test.available, 0)
			expectStock(t, other, test.otherAvailable, 0)

			// The reservation is closed: another message cannot change the stock again.
			handle(t, newMessage("inventory.release", orderID))
			expectStock(t, productID, test.available, 0)
			expectAnswers(t, orderID, "inventory.reserved")
		})
	}
}

func TestReserveAllOrNothing(t *testing.T) {
	enough, orderID := newProduct(t, 5), uuid.New()
	for _, missing := range []uuid.UUID{newProduct(t, 1), uuid.New()} { // not enough, never set
		orderID = uuid.New()
		handle(t, newMessage("inventory.reserve", orderID, orderLine{enough, 2}, orderLine{missing, 2}))
		expectStock(t, enough, 5, 0)
		expectAnswers(t, orderID, "inventory.rejected")
	}
	// Nothing to give back.
	handle(t, newMessage("inventory.release", orderID))
	expectStock(t, enough, 5, 0)
}

func TestMessageReceivedTwice(t *testing.T) {
	productID, orderID := newProduct(t, 5), uuid.New()
	reserve := newMessage("inventory.reserve", orderID, orderLine{productID, 2})
	handle(t, reserve)
	handle(t, reserve)
	expectStock(t, productID, 3, 2)
	expectAnswers(t, orderID, "inventory.reserved")
}

func TestTwoOrdersForTheLastCards(t *testing.T) {
	for range 30 {
		a, b := newProduct(t, 1), newProduct(t, 1)
		first, second := uuid.New(), uuid.New()
		messages := []kit.Message{
			newMessage("inventory.reserve", first, orderLine{a, 1}, orderLine{b, 1}),
			// The other way round: without sorting, the two orders would block each other.
			newMessage("inventory.reserve", second, orderLine{b, 1}, orderLine{a, 1}),
		}
		var both sync.WaitGroup
		for _, message := range messages {
			both.Go(func() {
				if err := handleMessage(t.Context(), pool, message); err != nil {
					t.Error(err)
				}
			})
		}
		both.Wait()
		expectStock(t, a, 0, 1)
		expectStock(t, b, 0, 1)
		var reserved, rejected int
		err := pool.QueryRow(t.Context(), `
			SELECT count(*) FILTER (WHERE routing_key = 'inventory.reserved'),
			       count(*) FILTER (WHERE routing_key = 'inventory.rejected')
			FROM outbox WHERE payload->'data'->>'order_id' IN ($1, $2)`, first.String(), second.String()).
			Scan(&reserved, &rejected)
		if err != nil || reserved != 1 || rejected != 1 {
			t.Fatalf("%d reserved and %d rejected (%v), want one of each", reserved, rejected, err)
		}
	}
}

func TestFailureKeepsNothing(t *testing.T) {
	first, second, orderID := newProduct(t, 5), newProduct(t, 5), uuid.New()
	handle(t, newMessage("inventory.reserve", orderID, orderLine{first, 1}))

	// The same order again in a new message: the database refuses the second reservation.
	again := newMessage("inventory.reserve", orderID, orderLine{second, 1}, orderLine{first, 1})
	err := handleMessage(t.Context(), pool, again)
	if err == nil || errors.Is(err, kit.ErrUnreadable) {
		t.Fatalf("got %v, want an error that can be retried", err)
	}
	expectStock(t, first, 4, 1)
	expectStock(t, second, 5, 0)
	expectAnswers(t, orderID, "inventory.reserved")
	var recorded bool
	err = pool.QueryRow(t.Context(), `SELECT EXISTS (SELECT FROM processed_messages WHERE id = $1)`, again.ID).Scan(&recorded)
	if err != nil || recorded {
		t.Errorf("recorded: %v (%v), want the message to be tried again", recorded, err)
	}
}

func TestUnreadableMessages(t *testing.T) {
	product, order := uuid.New(), uuid.New()
	for name, message := range map[string]kit.Message{
		"unknown type":  newMessage("inventory.other", order),
		"no order":      newMessage("inventory.confirm", uuid.Nil),
		"no lines":      newMessage("inventory.reserve", order),
		"no product":    newMessage("inventory.reserve", order, orderLine{uuid.Nil, 1}),
		"zero quantity": newMessage("inventory.reserve", order, orderLine{product, 0}),
		"wrong shape":   {ID: uuid.NewString(), Type: "inventory.confirm", Data: json.RawMessage(`{"order_id":12}`)},
		"no data":       {ID: uuid.NewString(), Type: "inventory.confirm"},
	} {
		if err := handleMessage(t.Context(), pool, message); !errors.Is(err, kit.ErrUnreadable) {
			t.Errorf("%s: got %v, want ErrUnreadable", name, err)
		}
	}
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

// What we read and write matches the examples shared with order.
func TestContractExamples(t *testing.T) {
	var reserve stockRequest
	if err := kit.ReadData(readExample(t, "inventory.reserve"), &reserve); err != nil {
		t.Fatal(err)
	}
	if len(reserve.Lines) != 2 || reserve.Lines[0].Quantity != 2 {
		t.Fatalf("got %+v", reserve)
	}
	for _, answer := range []struct {
		messageType string
		available   int32
	}{{"inventory.reserved", 5}, {"inventory.rejected", 0}} {
		for _, line := range reserve.Lines {
			setStock(t, line.ProductID.String(), answer.available)
		}
		orderID := uuid.New()
		handle(t, newMessage("inventory.reserve", orderID, reserve.Lines...))
		var got kit.Message
		err := pool.QueryRow(t.Context(), `SELECT payload FROM outbox WHERE payload->'data'->>'order_id' = $1`, orderID.String()).Scan(&got)
		if err != nil {
			t.Fatal(err)
		}
		// Same fields and values as the example, except the order.
		var gotData, wantData map[string]any
		json.Unmarshal(got.Data, &gotData)
		json.Unmarshal(readExample(t, answer.messageType).Data, &wantData)
		wantData["order_id"] = orderID.String()
		if got.Type != answer.messageType || got.Version != 1 || got.OccurredAt.IsZero() || fmt.Sprint(gotData) != fmt.Sprint(wantData) {
			t.Errorf("got %+v with %v, want %s with %v", got, gotData, answer.messageType, wantData)
		}
	}
}
