package main

import (
	"context"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	amqp "github.com/rabbitmq/amqp091-go"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/postgres"
	"github.com/testcontainers/testcontainers-go/modules/rabbitmq"

	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

var (
	broker    *rabbitmq.RabbitMQContainer
	rabbitURL string
	pool      *pgxpool.Pool
)

// One real RabbitMQ and one real PostgreSQL for all the tests.
func TestMain(m *testing.M) {
	ctx := context.Background()
	var database *postgres.PostgresContainer
	var brokerErr, databaseErr error
	var both sync.WaitGroup
	both.Go(func() {
		if broker, brokerErr = rabbitmq.Run(ctx, "rabbitmq:4.4.2-management"); brokerErr == nil {
			rabbitURL, brokerErr = broker.AmqpURL(ctx)
		}
	})
	both.Go(func() { database, databaseErr = startDatabase(ctx) })
	both.Wait()
	code := 1
	if brokerErr != nil || databaseErr != nil {
		fmt.Println("start containers:", brokerErr, databaseErr)
	} else {
		code = m.Run()
	}
	testcontainers.TerminateContainer(broker)
	testcontainers.TerminateContainer(database)
	os.Exit(code)
}

func startDatabase(ctx context.Context) (*postgres.PostgresContainer, error) {
	container, err := postgres.Run(ctx, "postgres:18", postgres.BasicWaitStrategies())
	if err != nil {
		return container, err
	}
	url, err := container.ConnectionString(ctx, "sslmode=disable")
	if err != nil {
		return container, err
	}
	// The relay has no table of its own: it reads the outbox of a service.
	if err := kit.Migrate(ctx, url, os.DirFS("../inventory/migrations")); err != nil {
		return container, err
	}
	pool, err = pgxpool.New(ctx, url)
	return container, err
}

func startRelay(t *testing.T) {
	t.Helper()
	ctx, stop := context.WithCancel(context.Background())
	var background sync.WaitGroup
	background.Go(func() { relay{store: store{pool}, rabbitURL: rabbitURL}.run(ctx) })
	t.Cleanup(func() { stop(); background.Wait() })
}

func addToOutbox(t *testing.T, messageType string) uuid.UUID {
	t.Helper()
	id := uuid.New()
	_, err := pool.Exec(t.Context(), `INSERT INTO outbox (id, routing_key, payload) VALUES ($1, $2, $3)`,
		id, messageType, map[string]string{"id": id.String()})
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func isSent(t *testing.T, id uuid.UUID) (sent bool) {
	t.Helper()
	if err := pool.QueryRow(t.Context(), `SELECT sent_at IS NOT NULL FROM outbox WHERE id = $1`, id).Scan(&sent); err != nil {
		t.Fatal(err)
	}
	return sent
}

func waitUntilSent(t *testing.T, id uuid.UUID) {
	t.Helper()
	for deadline := time.Now().Add(20 * time.Second); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		if isSent(t, id) {
			return
		}
	}
	t.Fatalf("message %s was not sent", id)
}

// newQueue creates a queue for a type of message, as its consumer does.
func newQueue(t *testing.T, messageType string) *amqp.Channel {
	t.Helper()
	connection, channel, err := kit.Connect(rabbitURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { connection.Close() })
	if _, err := channel.QueueDeclare(messageType, true, false, false, false, amqp.Table{"x-queue-type": "quorum"}); err != nil {
		t.Fatal(err)
	}
	if err := channel.QueueBind(messageType, messageType, kit.Exchange, false, nil); err != nil {
		t.Fatal(err)
	}
	return channel
}

// expectOnly checks that a queue holds one message, this one.
func expectOnly(t *testing.T, channel *amqp.Channel, queue string, id uuid.UUID) {
	t.Helper()
	delivery, ok, err := channel.Get(queue, true)
	if err != nil || !ok {
		t.Fatalf("no message in %s: %v", queue, err)
	}
	if want := fmt.Sprintf(`{"id": "%s"}`, id); string(delivery.Body) != want || delivery.MessageId != id.String() {
		t.Errorf("got %s with id %s, want %s", delivery.Body, delivery.MessageId, want)
	}
	if _, ok, _ := channel.Get(queue, true); ok {
		t.Errorf("a second message is in %s", queue)
	}
}

// This is also the first start of the shop: nothing exists yet in RabbitMQ.
func TestMessageWithoutQueueWaits(t *testing.T) {
	startRelay(t)
	first := addToOutbox(t, "absent")
	time.Sleep(2 * time.Second) // several rounds would be possible
	if isSent(t, first) {
		t.Fatal("the message is marked as sent, but no queue received it")
	}

	// It does not block the ones after it, and leaves once its queue exists.
	present := newQueue(t, "present")
	second := addToOutbox(t, "present")
	waitUntilSent(t, second)
	expectOnly(t, present, "present", second)
	if isSent(t, first) {
		t.Fatal("the message is marked as sent, but no queue received it")
	}
	absent := newQueue(t, "absent")
	waitUntilSent(t, first)
	time.Sleep(3 * pause) // it must not leave again at the next rounds
	expectOnly(t, absent, "absent", first)
}

func TestReconnects(t *testing.T) {
	queue := newQueue(t, "reconnect")
	startRelay(t)
	before := addToOutbox(t, "reconnect")
	waitUntilSent(t, before)
	expectOnly(t, queue, "reconnect", before)

	code, _, err := broker.Exec(t.Context(), []string{"rabbitmqctl", "close_all_connections", "test"})
	if err != nil || code != 0 {
		t.Fatalf("close connections: code %d, %v", code, err)
	}
	after := addToOutbox(t, "reconnect")
	waitUntilSent(t, after)
	expectOnly(t, newQueue(t, "reconnect"), "reconnect", after)
}
