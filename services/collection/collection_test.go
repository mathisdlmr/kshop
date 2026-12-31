package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/postgres"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"

	collectionv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/collection/v1"
	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

var pool *pgxpool.Pool

// One real PostgreSQL for all the tests. Each test has its own users.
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

// readExample returns an event shared with order, with another id and another user.
func readExample(t *testing.T, name, userID string) kit.Message {
	t.Helper()
	body, err := os.ReadFile("../../contracts/events/" + name + ".json")
	if err != nil {
		t.Fatal(err)
	}
	var message kit.Message
	if err := json.Unmarshal(body, &message); err != nil {
		t.Fatal(err)
	}
	var data map[string]any
	if err := json.Unmarshal(message.Data, &data); err != nil {
		t.Fatal(err)
	}
	data["user_id"] = userID
	message.ID = uuid.NewString()
	message.Data, _ = json.Marshal(data)
	return message
}

func handle(t *testing.T, message kit.Message) {
	t.Helper()
	if err := handleEvent(t.Context(), pool, message); err != nil {
		t.Fatal(err)
	}
}

func get(ctx context.Context, userID string, request *collectionv1.GetCollectionRequest) (*collectionv1.GetCollectionResponse, error) {
	ctx = metadata.NewIncomingContext(ctx, metadata.Pairs("x-user-id", userID))
	return (&grpcServer{pool: pool}).GetCollection(ctx, request)
}

// expect compares the collection, written as "total | product quantity, ... | category count, ...".
func expect(t *testing.T, userID string, request *collectionv1.GetCollectionRequest, want string) {
	t.Helper()
	request.Page = max(request.Page, 1)
	if request.PageSize == 0 {
		request.PageSize = 10
	}
	response, err := get(t.Context(), userID, request)
	if err != nil {
		t.Fatal(err)
	}
	got := fmt.Sprintf("%d |", response.Total)
	for _, product := range response.Products {
		got += fmt.Sprintf(" %s %d,", product.Name, product.Quantity)
	}
	got += " |"
	for _, category := range response.Categories {
		got += fmt.Sprintf(" %s %d,", category.Name, category.OwnedCount)
	}
	if got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}
}

func TestConfirmedOrder(t *testing.T) {
	alice, bob := uuid.NewString(), uuid.NewString()
	order := readExample(t, "order.confirmed", alice)
	handle(t, order)
	handle(t, order) // Kafka can give the same event twice
	expect(t, alice, &collectionv1.GetCollectionRequest{}, "2 | First card 2, Second card 1, | First set 1, Second set 1,")
	expect(t, bob, &collectionv1.GetCollectionRequest{}, "0 | |")

	response, err := get(t.Context(), alice, &collectionv1.GetCollectionRequest{Page: 1, PageSize: 1})
	if err != nil {
		t.Fatal(err)
	}
	first := response.Products[0]
	if first.ProductId != "01a2a476-876e-70ac-b723-898c4ea0b00a" || first.ImageUrl != "/api/images/test-001.webp" || first.Category != "First set" {
		t.Errorf("got %v", first)
	}

	// Another order of the same products adds up.
	handle(t, readExample(t, "order.confirmed", alice))
	expect(t, alice, &collectionv1.GetCollectionRequest{}, "2 | First card 4, Second card 2, | First set 1, Second set 1,")
}

func TestCategoryAndPages(t *testing.T) {
	user := uuid.NewString()
	handle(t, readExample(t, "order.confirmed", user))
	const categories = "| First set 1, Second set 1,"
	expect(t, user, &collectionv1.GetCollectionRequest{Category: "Second set"}, "1 | Second card 1, "+categories)
	expect(t, user, &collectionv1.GetCollectionRequest{Category: "unknown"}, "0 | "+categories)
	expect(t, user, &collectionv1.GetCollectionRequest{Page: 2, PageSize: 1}, "2 | Second card 1, "+categories)
}

func TestOtherEventsAddNothing(t *testing.T) {
	user := uuid.NewString()
	handle(t, readExample(t, "order.created", user))
	handle(t, readExample(t, "order.cancelled", user))
	expect(t, user, &collectionv1.GetCollectionRequest{}, "0 | |")
}

func TestUnreadableEvents(t *testing.T) {
	const order = `{"order_id":"0193f0a2-7c1e-7b52-9d0e-2f6f1f0c9a11","user_id":"a","lines":[%s]}`
	const product = `{"product_id":"01a2a476-876e-70ac-b723-898c4ea0b00a","quantity":%d}`
	for _, message := range []kit.Message{
		{Type: "order.lost", Data: json.RawMessage(`{}`)},
		{Type: "order.confirmed", Data: json.RawMessage(`{}`)},
		{Type: "order.confirmed", Data: json.RawMessage(`{"order_id":"1"}`)},
		{Type: "order.confirmed", Data: json.RawMessage(fmt.Sprintf(order, ""))},
		{Type: "order.confirmed", Data: json.RawMessage(fmt.Sprintf(order, `{"quantity":1}`))},
		{Type: "order.confirmed", Data: json.RawMessage(fmt.Sprintf(order, fmt.Sprintf(product, 0)))},
	} {
		message.ID = uuid.NewString()
		if err := handleEvent(t.Context(), pool, message); !errors.Is(err, kit.ErrUnreadable) {
			t.Errorf("%s %s: got %v, want ErrUnreadable", message.Type, message.Data, err)
		}
	}
}

func TestInvalidRequests(t *testing.T) {
	for _, test := range []struct {
		userID  string
		request *collectionv1.GetCollectionRequest
		want    codes.Code
	}{
		{"", &collectionv1.GetCollectionRequest{Page: 1, PageSize: 10}, codes.Unauthenticated},
		{"a", &collectionv1.GetCollectionRequest{Page: 0, PageSize: 10}, codes.InvalidArgument},
		{"a", &collectionv1.GetCollectionRequest{Page: 1, PageSize: 0}, codes.InvalidArgument},
		{"a", &collectionv1.GetCollectionRequest{Page: 1, PageSize: 101}, codes.InvalidArgument},
		{"a", &collectionv1.GetCollectionRequest{Page: 1, PageSize: 10, Category: "\x00"}, codes.InvalidArgument},
	} {
		if _, err := get(t.Context(), test.userID, test.request); status.Code(err) != test.want {
			t.Errorf("user %q, %v: got %v, want %s", test.userID, test.request, err, test.want)
		}
	}
	// No metadata at all.
	if _, err := (&grpcServer{pool: pool}).GetCollection(t.Context(), &collectionv1.GetCollectionRequest{Page: 1, PageSize: 10}); status.Code(err) != codes.Unauthenticated {
		t.Errorf("got %v, want Unauthenticated", err)
	}
}

const firstCard = "01a2a476-876e-70ac-b723-898c4ea0b00a" // in the example of order.confirmed

func setCopies(t *testing.T, userID, productID, name string, quantity int32) {
	t.Helper()
	ctx := metadata.NewIncomingContext(t.Context(), metadata.Pairs("x-user-id", userID))
	_, err := (&grpcServer{pool: pool}).SetAddedQuantity(ctx, &collectionv1.SetAddedQuantityRequest{
		ProductId: productID, Name: name, ImageUrl: "/a.webp", Category: "First set", Quantity: quantity,
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestAddedByHand(t *testing.T) {
	alice, bob, other := uuid.NewString(), uuid.NewString(), uuid.NewString()
	all := &collectionv1.GetCollectionRequest{}
	setCopies(t, alice, other, "Other card", 3)
	setCopies(t, alice, other, "Other card", 1) // replaces, does not add up
	setCopies(t, alice, firstCard, "First card, renamed", 5) // more recent than the purchase
	handle(t, readExample(t, "order.confirmed", alice))
	expect(t, alice, all, "3 | First card, renamed 7, Other card 1, Second card 1, | First set 2, Second set 1,")
	expect(t, bob, all, "0 | |")

	ctx := metadata.NewIncomingContext(t.Context(), metadata.Pairs("x-user-id", alice))
	copies, err := (&grpcServer{pool: pool}).GetOwnedQuantity(ctx, &collectionv1.GetOwnedQuantityRequest{ProductId: firstCard})
	if err != nil || copies.Bought != 2 || copies.Added != 5 {
		t.Errorf("got %v, %v", copies, err)
	}
	copies, err = (&grpcServer{pool: pool}).GetOwnedQuantity(ctx, &collectionv1.GetOwnedQuantityRequest{ProductId: uuid.NewString()})
	if err != nil || copies.Bought != 0 || copies.Added != 0 {
		t.Errorf("unknown product: got %v, %v", copies, err)
	}

	// 0 removes what was added, never what was bought.
	setCopies(t, alice, other, "", 0)
	setCopies(t, alice, firstCard, "", 0)
	expect(t, alice, all, "2 | First card 2, Second card 1, | First set 1, Second set 1,")
}

// What docs/runbooks/relecture-kafka.md does to repair the purchases of the service.
func TestReadingKafkaAgainKeepsTheAddedProducts(t *testing.T) {
	user := uuid.NewString()
	order := readExample(t, "order.confirmed", user)
	handle(t, order)
	setCopies(t, user, firstCard, "First card", 5)
	if _, err := pool.Exec(t.Context(), "TRUNCATE owned_products, processed_messages"); err != nil {
		t.Fatal(err)
	}
	expect(t, user, &collectionv1.GetCollectionRequest{}, "1 | First card 5, | First set 1,")
	handle(t, order)
	expect(t, user, &collectionv1.GetCollectionRequest{}, "2 | First card 7, Second card 1, | First set 1, Second set 1,")
}

func TestInvalidAddedQuantity(t *testing.T) {
	for _, test := range []struct {
		userID  string
		request *collectionv1.SetAddedQuantityRequest
		want    codes.Code
	}{
		{"", &collectionv1.SetAddedQuantityRequest{ProductId: firstCard}, codes.Unauthenticated},
		{"a", &collectionv1.SetAddedQuantityRequest{ProductId: "x"}, codes.InvalidArgument},
		{"a", &collectionv1.SetAddedQuantityRequest{ProductId: firstCard, Quantity: -1}, codes.InvalidArgument},
		{"a", &collectionv1.SetAddedQuantityRequest{ProductId: firstCard, Quantity: 1000}, codes.InvalidArgument},
		{"a", &collectionv1.SetAddedQuantityRequest{ProductId: firstCard, Quantity: 1}, codes.InvalidArgument},
	} {
		ctx := metadata.NewIncomingContext(t.Context(), metadata.Pairs("x-user-id", test.userID))
		if _, err := (&grpcServer{pool: pool}).SetAddedQuantity(ctx, test.request); status.Code(err) != test.want {
			t.Errorf("user %q, %v: got %v, want %s", test.userID, test.request, err, test.want)
		}
	}
}
