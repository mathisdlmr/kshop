// The inventory service owns the stock.
package main

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"os"
	"sync"

	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc"

	inventoryv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/inventory/v1"
	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

// Same ports everywhere, see docs/specs/05-regles-de-code.md.
const (
	grpcPort   = 50053
	healthPort = 9053
)

// The SQL files are inside the program: there is nothing else to deploy.
//
//go:embed migrations/*.sql
var migrations embed.FS

func main() {
	kit.Main("inventory", run)
}

// Usage: inventory [migrate]
func run(ctx context.Context) error {
	databaseURL, err := kit.Env("INVENTORY_DATABASE_URL")
	if err != nil {
		return err
	}
	if len(os.Args) > 1 && os.Args[1] == "migrate" {
		return migrate(ctx, databaseURL)
	}

	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer pool.Close()
	consumer, err := kit.NewConsumer("inventory", messageTypes, func(ctx context.Context, message kit.Message) error {
		return handleMessage(ctx, pool, message)
	})
	if err != nil {
		return err
	}
	kit.ServeHealth(healthPort, pool.Ping)

	// Messages in the background, calls here. Both stop on SIGTERM.
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	var background sync.WaitGroup
	background.Go(func() { consumer.Run(ctx) })
	err = kit.ServeGRPC(ctx, grpcPort, func(server *grpc.Server) {
		inventoryv1.RegisterInventoryServiceServer(server, &grpcServer{store: store{pool}})
	})
	stop()            // if the server failed, the consumer is still running
	background.Wait() // the message in progress still needs the database
	return err
}

func migrate(ctx context.Context, databaseURL string) error {
	files, err := fs.Sub(migrations, "migrations")
	if err != nil {
		return err
	}
	return kit.Migrate(ctx, databaseURL, files)
}
