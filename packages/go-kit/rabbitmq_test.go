package kit

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/rabbitmq"
)

var (
	broker *rabbitmq.RabbitMQContainer
	url    string
)

// One real RabbitMQ for all the tests, each with its own queue.
func TestMain(m *testing.M) {
	ctx := context.Background()
	var err error
	broker, err = rabbitmq.Run(ctx, "rabbitmq:4.4.2-management")
	if err == nil {
		url, err = broker.AmqpURL(ctx)
	}
	if err != nil {
		fmt.Println("start RabbitMQ:", err)
		os.Exit(1)
	}
	code := m.Run()
	testcontainers.TerminateContainer(broker)
	os.Exit(code)
}

// start runs a consumer named after the test. The function it returns stops it and waits.
func start(t *testing.T, handle func(context.Context, Message) error) (stop func()) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	consumer := Consumer{
		URL: url, Service: t.Name(), Types: []string{t.Name()},
		RetryMin: 50 * time.Millisecond, RetryMax: time.Second, Handle: handle,
	}
	go func() { consumer.Run(ctx); close(done) }()
	stop = func() { cancel(); <-done }
	t.Cleanup(stop)
	// Without a binding, RabbitMQ throws messages away. The consumer comes after the bindings.
	eventually(t, "the consumer is ready", func() bool {
		queue, err := channel(t).QueueDeclarePassive(t.Name(), true, false, false, false, nil)
		return err == nil && queue.Consumers == 1
	})
	return stop
}

func channel(t *testing.T) *amqp.Channel {
	t.Helper()
	connection, err := amqp.Dial(url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { connection.Close() })
	channel, err := connection.Channel()
	if err != nil {
		t.Fatal(err)
	}
	return channel
}

func publish(t *testing.T, body string) {
	t.Helper()
	err := channel(t).PublishWithContext(t.Context(), Exchange, t.Name(), true, false,
		amqp.Publishing{Body: []byte(body), DeliveryMode: amqp.Persistent})
	if err != nil {
		t.Fatal(err)
	}
}

// count returns the number of messages waiting in a queue.
func count(t *testing.T, queue string) int {
	t.Helper()
	state, err := channel(t).QueueDeclarePassive(queue, true, false, false, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	return state.Messages
}

func eventually(t *testing.T, what string, check func() bool) {
	t.Helper()
	for deadline := time.Now().Add(15 * time.Second); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		if check() {
			return
		}
	}
	t.Fatalf("timeout: %s", what)
}

const valid = `{"id":"0193f0a2-7c20-7000-8000-000000000001","type":"x","version":1,"data":{}}`

func TestMessageThatAlwaysFails(t *testing.T) {
	t.Parallel()
	var calls atomic.Int32
	start(t, func(context.Context, Message) error {
		calls.Add(1)
		return errors.New("database is down")
	})
	begin := time.Now()
	publish(t, valid)
	eventually(t, "the message is in the DLQ", func() bool { return count(t, t.Name()+".dlq") == 1 })
	if waited := time.Since(begin); waited < 750*time.Millisecond {
		t.Errorf("in the DLQ after %s, want at least 50+100+150+200+250 ms", waited)
	}
	if calls.Load() != 6 {
		t.Errorf("handled %d times, want 6", calls.Load())
	}
}

func TestMessageThatFailsOnce(t *testing.T) {
	t.Parallel()
	var calls atomic.Int32
	stop := start(t, func(context.Context, Message) error {
		if calls.Add(1) == 1 {
			return errors.New("database is down")
		}
		return nil
	})
	publish(t, valid)
	eventually(t, "the message is retried", func() bool { return calls.Load() == 2 })
	// It only comes if the first message was acknowledged, since we take one at a time.
	publish(t, valid)
	eventually(t, "the next message arrives", func() bool { return calls.Load() == 3 })
	stop()
	if queue, dlq := count(t, t.Name()), count(t, t.Name()+".dlq"); queue != 0 || dlq != 0 {
		t.Errorf("%d messages in the queue and %d in the DLQ, want none", queue, dlq)
	}
}

// Not parallel: it reads the logs of every test.
func TestMessageMovedFromTheDLQStartsAgain(t *testing.T) {
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	defer slog.SetDefault(previous)
	stop := start(t, func(context.Context, Message) error { return errors.New("database is down") })
	// "Move messages" keeps the headers, so the count of the first 6 attempts.
	err := channel(t).PublishWithContext(t.Context(), Exchange, t.Name(), true, false,
		amqp.Publishing{Body: []byte(valid), Headers: amqp.Table{"x-delivery-count": int64(6)}})
	if err != nil {
		t.Fatal(err)
	}
	eventually(t, "the message is in the DLQ", func() bool { return count(t, t.Name()+".dlq") == 1 })
	stop()
	for attempt := 1; attempt <= 6; attempt++ {
		if want := fmt.Sprintf("attempt=%d ", attempt); strings.Count(logs.String(), want) != 1 {
			t.Errorf("want %q once in the logs", want)
		}
	}
	if strings.Count(logs.String(), "sent to the DLQ") != 1 {
		t.Error("want one line about the DLQ")
	}
	if t.Failed() {
		t.Log(logs.String())
	}
}

func TestMessageContinuesTheTraceOfItsSender(t *testing.T) {
	stopTracing, err := startTracing(t.Context(), "test")
	if err != nil {
		t.Fatal(err)
	}
	defer stopTracing()
	seen := make(chan *string, 1)
	start(t, func(ctx context.Context, _ Message) error { seen <- traceparent(ctx); return nil })
	const parent = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"
	err = channel(t).PublishWithContext(t.Context(), Exchange, t.Name(), true, false,
		amqp.Publishing{Body: []byte(valid), Headers: amqp.Table{"traceparent": parent}})
	if err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-seen:
		if got == nil || *got == parent || !strings.Contains(*got, "0af7651916cd43dd8448eb211c80319c") {
			t.Errorf("got %v, want another span of the same trace", got)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("no message received")
	}
}

func TestUnreadableMessage(t *testing.T) {
	t.Parallel()
	var calls atomic.Int32
	start(t, func(context.Context, Message) error {
		calls.Add(1)
		return fmt.Errorf("%w: unknown type", ErrUnreadable)
	})
	for _, body := range []string{`not json`, `{"type":"x"}`, `{"id":"1","type":"x"}`, valid} {
		publish(t, body)
	}
	eventually(t, "the 4 messages are in the DLQ", func() bool { return count(t, t.Name()+".dlq") == 4 })
	if calls.Load() != 1 {
		t.Errorf("handled %d times, want 1: only the last message has a valid envelope", calls.Load())
	}
}

func TestStopFinishesTheMessageInProgress(t *testing.T) {
	t.Parallel()
	started := make(chan struct{})
	var finished atomic.Bool
	stop := start(t, func(ctx context.Context, _ Message) error {
		close(started)
		time.Sleep(300 * time.Millisecond)
		finished.Store(ctx.Err() == nil)
		return nil
	})
	publish(t, valid)
	<-started
	stop()
	if !finished.Load() {
		t.Error("the message was interrupted")
	}
	if n := count(t, t.Name()); n != 0 {
		t.Errorf("%d messages left in the queue, want 0", n)
	}
}

// Not parallel: it cuts the connections of every test.
func TestReconnects(t *testing.T) {
	received := make(chan struct{}, 1)
	start(t, func(context.Context, Message) error { received <- struct{}{}; return nil })
	code, _, err := broker.Exec(t.Context(), []string{"rabbitmqctl", "close_all_connections", "test"})
	if err != nil || code != 0 {
		t.Fatalf("close connections: code %d, %v", code, err)
	}
	publish(t, valid)
	select {
	case <-received:
	case <-time.After(15 * time.Second):
		t.Fatal("no message received after the connection was lost")
	}
}

func TestInvalidURLHidesThePassword(t *testing.T) {
	err := Consumer{URL: "amqp://kshop:s3cr/et@localhost:5672"}.consume(t.Context())
	if err == nil || strings.Contains(err.Error(), "s3cr") {
		t.Errorf("got %v", err)
	}
}

func TestReadsEveryExample(t *testing.T) {
	files, _ := filepath.Glob("../../contracts/events/*.json")
	if len(files) == 0 {
		t.Fatal("no example found")
	}
	for _, file := range files {
		body, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		message, err := decode(body)
		if err != nil || message.Type+".json" != filepath.Base(file) || message.OccurredAt.IsZero() {
			t.Errorf("%s: %+v, %v", file, message, err)
		}
	}
}
