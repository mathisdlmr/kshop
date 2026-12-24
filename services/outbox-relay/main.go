// The outbox relay publishes to RabbitMQ the messages that a service wrote to its outbox table.
// Each database with an outbox has its own relay.
package main

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/jackc/pgx/v5/pgxpool"

	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

func main() {
	kit.Main("outbox-relay", run)
}

func run(ctx context.Context) error {
	databaseURL, err := kit.Env("DATABASE_URL")
	if err != nil {
		return err
	}
	rabbitURL, err := kit.Env("RABBITMQ_URL")
	if err != nil {
		return err
	}
	// Not a constant like in the other services: several relays can run on the same machine.
	healthPort, err := kit.EnvNumber("HEALTH_PORT")
	if err != nil {
		return err
	}
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer pool.Close()
	// Every relay has the same name: the database tells them apart in the logs.
	slog.SetDefault(slog.With("database", pool.Config().ConnConfig.Database))

	kit.ServeHealth(healthPort, pool.Ping)
	relay{store: store{pool}, rabbitURL: rabbitURL}.run(ctx)
	return nil
}
