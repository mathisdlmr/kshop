package kit

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/wait"
	"github.com/twmb/franz-go/pkg/kgo"
)

// startKafka runs a real Kafka with the topic "events". It tells its clients to use localhost:9092,
// but Docker gives it another port: the clients of the tests always connect to that one.
func startKafka(t *testing.T) kgo.Opt {
	t.Helper()
	container, err := testcontainers.Run(t.Context(), "apache/kafka:4.4.0",
		testcontainers.WithExposedPorts("9092/tcp"),
		testcontainers.WithWaitStrategy(wait.ForLog("Kafka Server started")))
	testcontainers.CleanupContainer(t, container)
	if err != nil {
		t.Fatal(err)
	}
	address, err := container.PortEndpoint(t.Context(), "9092/tcp", "")
	if err != nil {
		t.Fatal(err)
	}
	code, _, err := container.Exec(t.Context(), []string{"/opt/kafka/bin/kafka-topics.sh",
		"--bootstrap-server", "localhost:9092", "--create", "--topic", "events"})
	if err != nil || code != 0 {
		t.Fatalf("create the topic: code %d, %v", code, err)
	}
	t.Setenv("KAFKA_BROKER", "localhost:9092")
	return kgo.Dialer(func(ctx context.Context, network, _ string) (net.Conn, error) {
		return new(net.Dialer).DialContext(ctx, network, address)
	})
}

// journal keeps what several goroutines write: the logs, or the messages handled.
type journal struct {
	mutex sync.Mutex
	text  bytes.Buffer
}

func (j *journal) Write(line []byte) (int, error) {
	j.mutex.Lock()
	defer j.mutex.Unlock()
	return j.text.Write(line)
}

func (j *journal) String() string {
	j.mutex.Lock()
	defer j.mutex.Unlock()
	return j.text.String()
}

func startReader(t *testing.T, topic string, dialer kgo.Opt, handle func(context.Context, Message) error) (stop func()) {
	t.Helper()
	reader, err := NewReader("test", topic, handle, dialer)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { reader.Run(ctx); close(done) }()
	stop = func() { cancel(); <-done }
	t.Cleanup(stop)
	return stop
}

// Not parallel: it reads the logs.
func TestReader(t *testing.T) {
	dialer := startKafka(t)
	logs := &journal{}
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
	defer slog.SetDefault(previous)

	producer, err := kgo.NewClient(kgo.SeedBrokers("localhost:9092"), dialer, kgo.DefaultProduceTopic("events"))
	if err != nil {
		t.Fatal(err)
	}
	defer producer.Close()
	send := func(bodies ...string) {
		t.Helper()
		for _, body := range bodies {
			if err := producer.ProduceSync(t.Context(), kgo.StringRecord(body)).FirstErr(); err != nil {
				t.Fatal(err)
			}
		}
	}
	event := func(name string) string {
		return fmt.Sprintf(`{"id":"0193f0a2-7c20-7000-8000-000000000001","type":"%s","version":1,"data":{}}`, name)
	}

	// These messages are older than the group: it must read them too.
	send(event("first"), "not json", event("unknown"), event("fails-once"), event("last"))
	handled := &journal{}
	failed := false
	handle := func(_ context.Context, message Message) error {
		fmt.Fprintln(handled, message.Type)
		if message.Type == "unknown" {
			return fmt.Errorf("%w: unknown type", ErrUnreadable)
		}
		if message.Type == "fails-once" && !failed {
			failed = true
			return errors.New("database is down")
		}
		return nil
	}
	expect := func(types ...string) {
		t.Helper()
		if got := strings.Fields(handled.String()); !slices.Equal(got, types) {
			t.Errorf("handled %v, want %v", got, types)
		}
	}

	stop := startReader(t, "events", dialer, handle)
	eventually(t, "the last message is handled", func() bool { return strings.Contains(handled.String(), "last") })
	stop()
	// "last" waited for the message that failed.
	expect("first", "unknown", "fails-once", "fails-once", "last")
	if n := strings.Count(logs.String(), "message skipped: unreadable"); n != 2 {
		t.Errorf("%d lines about unreadable messages, want 2\n%s", n, logs)
	}

	// After a restart, only the next message is read.
	send(event("after-restart"))
	stop = startReader(t, "events", dialer, handle)
	eventually(t, "the next message is handled", func() bool { return strings.Contains(handled.String(), "after-restart") })
	stop()
	expect("first", "unknown", "fails-once", "fails-once", "last", "after-restart")

	// A wrong topic name must be visible.
	startReader(t, "evnets", dialer, handle)
	eventually(t, "the logs mention the topic", func() bool {
		return strings.Contains(logs.String(), "topic=evnets error=") && strings.Contains(logs.String(), "UNKNOWN_TOPIC")
	})
}

// A message that fails during the stop is not lost: the next start reads it again.
func TestReaderStoppedDuringAFailure(t *testing.T) {
	dialer := startKafka(t)
	producer, err := kgo.NewClient(kgo.SeedBrokers("localhost:9092"), dialer)
	if err != nil {
		t.Fatal(err)
	}
	defer producer.Close()
	if err := producer.ProduceSync(t.Context(), &kgo.Record{Topic: "events", Value: []byte(valid)}).FirstErr(); err != nil {
		t.Fatal(err)
	}
	calls := make(chan struct{}, 10)
	stop := startReader(t, "events", dialer, func(context.Context, Message) error {
		calls <- struct{}{}
		return errors.New("database is down")
	})
	<-calls
	stop()
	startReader(t, "events", dialer, func(context.Context, Message) error { calls <- struct{}{}; return nil })
	select {
	case <-calls:
	case <-time.After(15 * time.Second):
		t.Fatal("the message was lost")
	}
}
