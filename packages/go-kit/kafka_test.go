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
		"--bootstrap-server", "localhost:9092", "--create", "--topic", "events", "--partitions", "3"})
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
			if err := producer.ProduceSync(t.Context(), kgo.KeyStringRecord("same", body)).FirstErr(); err != nil {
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

// When a second reader arrives, Kafka gives it some of the partitions. A message that the first one was
// still trying must not be written after the newer ones.
func TestTwoReaders(t *testing.T) {
	dialer := startKafka(t)
	producer, err := kgo.NewClient(kgo.SeedBrokers("localhost:9092"), dialer,
		kgo.DefaultProduceTopic("events"), kgo.RecordPartitioner(kgo.ManualPartitioner()))
	if err != nil {
		t.Fatal(err)
	}
	defer producer.Close()
	send := func(partition, version int) {
		t.Helper()
		body := fmt.Sprintf(`{"id":"0193f0a2-7c20-7000-8000-000000000001","type":"test","version":1,"data":{"partition":%d,"version":%d}}`, partition, version)
		record := &kgo.Record{Partition: int32(partition), Value: []byte(body)}
		if err := producer.ProduceSync(t.Context(), record).FirstErr(); err != nil {
			t.Fatal(err)
		}
	}

	var mutex sync.Mutex
	saved, savedBy := map[int]int{}, map[int]string{} // the version of each partition, and its reader
	firstIsDown, firstTried := false, false
	handler := func(reader string) func(context.Context, Message) error {
		return func(_ context.Context, message Message) error {
			var data struct{ Partition, Version int }
			if err := ReadData(message, &data); err != nil {
				return err
			}
			mutex.Lock()
			defer mutex.Unlock()
			if reader == "first" && firstIsDown {
				firstTried = true
				return errors.New("database is down")
			}
			if data.Version < saved[data.Partition] {
				t.Errorf("%s writes version %d after version %d", reader, data.Version, saved[data.Partition])
			}
			saved[data.Partition], savedBy[data.Partition] = data.Version, reader
			return nil
		}
	}
	locked := func(check func() bool) func() bool {
		return func() bool { mutex.Lock(); defer mutex.Unlock(); return check() }
	}

	// Find a partition that goes to the second reader.
	startReader(t, "events", dialer, handler("first"))
	send(0, 1)
	eventually(t, "the first reader works", locked(func() bool { return len(saved) == 1 }))
	stopSecond := startReader(t, "events", dialer, handler("second"))
	moved, version := -1, 1
	eventually(t, "the second reader has a partition", func() bool {
		version++
		for partition := range 3 {
			send(partition, version)
		}
		return locked(func() bool {
			for partition, reader := range savedBy {
				if reader == "second" {
					moved = partition
				}
			}
			return moved >= 0
		})()
	})
	stopSecond()
	eventually(t, "nothing is left to read", locked(func() bool {
		return saved[0] == version && saved[1] == version && saved[2] == version
	}))

	// Without the second reader, the first one gets a message of this partition and cannot write it.
	locked(func() bool { firstIsDown = true; return true })()
	send(moved, version+1)
	eventually(t, "the first reader has the message", locked(func() bool { return firstTried }))
	startReader(t, "events", dialer, handler("second"))
	send(moved, version+2)
	eventually(t, "the second reader has written both", locked(func() bool { return saved[moved] == version+2 }))

	// The first one can write again: it must have forgotten the message.
	locked(func() bool { firstIsDown = false; return true })()
	time.Sleep(readerRetryDelay + time.Second)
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
