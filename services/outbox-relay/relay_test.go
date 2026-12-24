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

// startRelay runs a relay. The function it returns stops it and waits.
func startRelay(t *testing.T) (stopAndWait func()) {
	t.Helper()
	ctx, stop := context.WithCancel(context.Background())
	var background sync.WaitGroup
	background.Go(func() { relay{store: store{pool}, rabbitURL: rabbitURL}.run(ctx) })
	stopAndWait = func() { stop(); background.Wait() }
	t.Cleanup(stopAndWait)
	return stopAndWait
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
	t.Cleanup(func() {
		channel.QueueDelete(messageType, false, false, false)
		connection.Close()
	})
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

	// It does not block the ones after it, and leaves once its queue exists.
	present := newQueue(t, "present")
	second := addToOutbox(t, "present")
	waitUntilSent(t, second)
	expectOnly(t, present, "present", second)
	// The relay takes the oldest first, so it has already tried this one.
	if isSent(t, first) {
		t.Fatal("the message is marked as sent, but no queue received it")
	}
	absent := newQueue(t, "absent")
	waitUntilSent(t, first)
	time.Sleep(3 * pause) // it must not leave again at the next rounds
	expectOnly(t, absent, "absent", first)
}

func TestSendsTheTraceparent(t *testing.T) {
	queue := newQueue(t, "traced")
	startRelay(t)
	const want = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"
	id := uuid.New()
	_, err := pool.Exec(t.Context(), `INSERT INTO outbox (id, routing_key, payload, traceparent) VALUES ($1, 'traced', '{}', $2)`, id, want)
	if err != nil {
		t.Fatal(err)
	}
	waitUntilSent(t, id)
	delivery, ok, err := queue.Get("traced", true)
	if err != nil || !ok || delivery.Headers["traceparent"] != want {
		t.Errorf("got headers %v (%v), want traceparent %s", delivery.Headers, err, want)
	}
}

func TestReconnects(t *testing.T) {
	queue := newQueue(t, "reconnect")
	startRelay(t)
	before := addToOutbox(t, "reconnect")
	waitUntilSent(t, before)
	expectOnly(t, queue, "reconnect", before)

	rabbitmqctl(t, "close_all_connections", "test")
	after := addToOutbox(t, "reconnect")
	waitUntilSent(t, after)
	expectOnly(t, newQueue(t, "reconnect"), "reconnect", after)
}

func rabbitmqctl(t *testing.T, arguments ...string) {
	t.Helper()
	code, _, err := broker.Exec(context.Background(), append([]string{"rabbitmqctl"}, arguments...))
	if err != nil || code != 0 {
		t.Fatalf("rabbitmqctl %v: code %d, %v", arguments, code, err)
	}
}

// Short of memory, RabbitMQ keeps the connection open but reads nothing more from it.
func TestStopsWhenRabbitMQIsShortOfMemory(t *testing.T) {
	newQueue(t, "memory")
	stopRelay := startRelay(t)
	waitUntilSent(t, addToOutbox(t, "memory"))

	t.Cleanup(func() { rabbitmqctl(t, "set_vm_memory_high_watermark", "0.6") })
	rabbitmqctl(t, "set_vm_memory_high_watermark", "0.00001")
	time.Sleep(time.Second) // the alarm takes a moment
	blocked := addToOutbox(t, "memory")
	time.Sleep(2 * pause) // the relay is now waiting for a confirmation

	stopped := make(chan struct{})
	go func() { stopRelay(); close(stopped) }()
	select {
	case <-stopped:
	case <-time.After(30 * time.Second):
		t.Error("the relay does not stop")
	}
	if isSent(t, blocked) {
		t.Error("the message is marked as sent, but RabbitMQ did not confirm it")
	}
}
