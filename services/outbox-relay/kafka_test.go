package main

import (
	"context"
	"fmt"
	"net"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/wait"
	"github.com/twmb/franz-go/pkg/kgo"
)

// startKafka runs a real Kafka. It tells its clients to use localhost:9092, but Docker gives it
// another port: the clients of the tests always connect to that one.
func startKafka(t *testing.T) (testcontainers.Container, kgo.Opt) {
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
	return container, kgo.Dialer(func(ctx context.Context, network, _ string) (net.Conn, error) {
		return new(net.Dialer).DialContext(ctx, network, address)
	})
}

func createTopic(t *testing.T, kafka testcontainers.Container, topic string) {
	t.Helper()
	code, _, err := kafka.Exec(t.Context(), []string{"/opt/kafka/bin/kafka-topics.sh",
		"--bootstrap-server", "localhost:9092", "--create", "--topic", topic})
	if err != nil || code != 0 {
		t.Fatalf("create topic %s: code %d, %v", topic, code, err)
	}
}

func addToKafkaOutbox(t *testing.T, topic, key string) uuid.UUID {
	t.Helper()
	id := uuid.New()
	_, err := pool.Exec(t.Context(), `
		INSERT INTO outbox (id, routing_key, payload, traceparent, topic, key) VALUES ($1, 'test', $2, 'a-trace', $3, $4)`,
		id, map[string]string{"id": id.String()}, topic, key)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func TestKafkaKeepsTheOrder(t *testing.T) {
	kafka, dialer := startKafka(t)
	createTopic(t, kafka, "present")
	// No retry inside the client: a missing topic fails at once, not after 4 seconds.
	client, err := newKafkaClient("localhost:9092", dialer, kgo.UnknownTopicRetries(0))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(client.Close)
	ctx, stop := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	go func() { kafkaRelay{store: store{pool}, client: client}.run(ctx); close(stopped) }()
	t.Cleanup(func() { stop(); <-stopped })
	startRelay(t) // the loop of RabbitMQ, on the same outbox

	first := addToKafkaOutbox(t, "present", "a")
	waitUntilSent(t, first)

	// A message that cannot leave blocks the ones after it, but not those of RabbitMQ.
	blocked := addToKafkaOutbox(t, "absent", "a")
	next := addToKafkaOutbox(t, "present", "b")
	queue := newQueue(t, "beside")
	beside := addToOutbox(t, "beside")
	waitUntilSent(t, beside)
	expectOnly(t, queue, "beside", beside)
	time.Sleep(4 * pause)
	if isSent(t, blocked) || isSent(t, next) {
		t.Fatal("a message left before its turn")
	}

	createTopic(t, kafka, "absent")
	waitUntilSent(t, next)
	if !isSent(t, blocked) {
		t.Error("the blocked message was skipped")
	}

	records := readAll(t, dialer, "present", 2)
	for i, want := range []struct {
		id  uuid.UUID
		key string
	}{{first, "a"}, {next, "b"}} {
		record := records[i]
		if string(record.Key) != want.key || string(record.Value) != fmt.Sprintf(`{"id": "%s"}`, want.id) {
			t.Errorf("message %d: got key %s and %s, want %v", i, record.Key, record.Value, want)
		}
		if len(record.Headers) != 1 || record.Headers[0].Key != "traceparent" || string(record.Headers[0].Value) != "a-trace" {
			t.Errorf("message %d: got headers %v", i, record.Headers)
		}
	}
}

// readAll returns the messages of a topic, and fails if there are not exactly this many.
func readAll(t *testing.T, dialer kgo.Opt, topic string, count int) (records []*kgo.Record) {
	t.Helper()
	reader, err := newKafkaClient("localhost:9092", dialer, kgo.ConsumeTopics(topic))
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for ctx.Err() == nil { // until the end: one message too many must be seen
		records = append(records, reader.PollFetches(ctx).Records()...)
	}
	if len(records) != count {
		t.Fatalf("got %d messages in %s, want %d", len(records), topic, count)
	}
	return records
}
