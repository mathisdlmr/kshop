package main

import (
	"context"
	"fmt"
	"os"
	"slices"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/postgres"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	inventoryv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/inventory/v1"
)

var pool *pgxpool.Pool

// One real PostgreSQL for all the tests. Each test uses its own products.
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

func server() *grpcServer { return &grpcServer{store: store{pool}} }

func setStock(t *testing.T, productID string, available int32) *inventoryv1.Stock {
	t.Helper()
	response, err := server().SetStock(t.Context(), &inventoryv1.SetStockRequest{ProductId: productID, Available: available})
	if err != nil {
		t.Fatal(err)
	}
	return response.Stock
}

func TestGetStock(t *testing.T) {
	five, zero, unknown := uuid.NewString(), uuid.NewString(), uuid.NewString()
	setStock(t, five, 5)
	setStock(t, zero, 0)

	response, err := server().GetStock(t.Context(), &inventoryv1.GetStockRequest{ProductIds: []string{five, zero, unknown}})
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]int32{}
	for _, stock := range response.Stocks {
		got[stock.ProductId] = stock.Available
	}
	// The unknown product is absent, which is not the same as a stock of 0.
	if len(got) != 2 || got[five] != 5 || got[zero] != 0 {
		t.Errorf("got %v", got)
	}
}

func TestSetStockLeavesWhatIsReserved(t *testing.T) {
	productID := uuid.NewString()
	setStock(t, productID, 5)
	if _, err := pool.Exec(t.Context(), `UPDATE stock SET available = 3, reserved = 2 WHERE product_id = $1`, productID); err != nil {
		t.Fatal(err)
	}
	if stock := setStock(t, productID, 10); stock.Available != 10 || stock.Reserved != 2 {
		t.Errorf("got %v, want 10 available and 2 reserved", stock)
	}
}

func TestInvalidRequests(t *testing.T) {
	get := func(ids ...string) error {
		_, err := server().GetStock(t.Context(), &inventoryv1.GetStockRequest{ProductIds: ids})
		return err
	}
	set := func(id string, available int32) error {
		_, err := server().SetStock(t.Context(), &inventoryv1.SetStockRequest{ProductId: id, Available: available})
		return err
	}
	for name, err := range map[string]error{
		"get: not a UUID":     get("abc"),
		"get: too many":       get(slices.Repeat([]string{uuid.NewString()}, 101)...),
		"set: not a UUID":     set("", 1),
		"set: negative stock": set(uuid.NewString(), -1),
	} {
		if status.Code(err) != codes.InvalidArgument {
			t.Errorf("%s: got %v, want InvalidArgument", name, err)
		}
	}
	for _, count := range []int{0, 100} {
		if err := get(slices.Repeat([]string{uuid.NewString()}, count)...); err != nil {
			t.Errorf("%d products: got %v, want an answer", count, err)
		}
	}
}
