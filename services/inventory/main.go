// The inventory service owns the stock.
package main

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"os"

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
	kit.ServeHealth(healthPort, pool.Ping)
	return kit.ServeGRPC(ctx, grpcPort, func(server *grpc.Server) {
		inventoryv1.RegisterInventoryServiceServer(server, &grpcServer{store: store{pool}})
	})
}

func migrate(ctx context.Context, databaseURL string) error {
	files, err := fs.Sub(migrations, "migrations")
	if err != nil {
		return err
	}
	return kit.Migrate(ctx, databaseURL, files)
}
