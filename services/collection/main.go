// The collection service knows which products each user owns.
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

	collectionv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/collection/v1"
	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

// Same ports everywhere, see docs/specs/05-regles-de-code.md.
const (
	grpcPort   = 50057
	healthPort = 9057
)

// The SQL files are inside the program: there is nothing else to deploy.
//
//go:embed migrations/*.sql
var migrations embed.FS

func main() {
	kit.Main("collection", run)
}

// Usage: collection [migrate]
func run(ctx context.Context) error {
	databaseURL, err := kit.Env("COLLECTION_DATABASE_URL")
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
	reader, err := kit.NewReader("collection", "orders.events", func(ctx context.Context, message kit.Message) error {
		return handleEvent(ctx, pool, message)
	})
	if err != nil {
		return err
	}
	kit.ServeHealth(healthPort, pool.Ping)

	// Events in the background, calls here. Both stop on SIGTERM.
	ctx, stop := context.WithCancel(ctx)
	var background sync.WaitGroup
	background.Go(func() { reader.Run(ctx) })
	err = kit.ServeGRPC(ctx, grpcPort, func(server *grpc.Server) {
		collectionv1.RegisterCollectionServiceServer(server, &grpcServer{pool: pool})
	})
	stop()            // if the server failed, the reader is still running
	background.Wait() // the event in progress still needs the database
	return err
}

func migrate(ctx context.Context, databaseURL string) error {
	files, err := fs.Sub(migrations, "migrations")
	if err != nil {
		return err
	}
	return kit.Migrate(ctx, databaseURL, files)
}
