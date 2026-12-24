// The payment service pretends to charge the orders. No money is involved.
package main

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"os"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc"

	paymentv1 "github.com/mathisdlmr/kshop/contracts/gen/go/kshop/payment/v1"
	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

// Same ports everywhere, see docs/specs/05-regles-de-code.md.
const (
	grpcPort   = 50054
	healthPort = 9054
)

// How long "test_slow" takes. It must stay below the 30 seconds that a message can last.
const slowPayment = 10 * time.Second

// The SQL files are inside the program: there is nothing else to deploy.
//
//go:embed migrations/*.sql
var migrations embed.FS

func main() {
	kit.Main("payment", run)
}

// Usage: payment [migrate]
func run(ctx context.Context) error {
	databaseURL, err := kit.Env("PAYMENT_DATABASE_URL")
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
	handler := charger{pool: pool, slowPayment: slowPayment}
	consumer, err := kit.NewConsumer("payment", []string{"payment.charge"}, handler.handleMessage)
	if err != nil {
		return err
	}
	kit.ServeHealth(healthPort, pool.Ping)

	// Messages in the background, calls here. Both stop on SIGTERM.
	ctx, stop := context.WithCancel(ctx)
	var background sync.WaitGroup
	background.Go(func() { consumer.Run(ctx) })
	err = kit.ServeGRPC(ctx, grpcPort, func(server *grpc.Server) {
		paymentv1.RegisterPaymentServiceServer(server, &grpcServer{pool: pool})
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
