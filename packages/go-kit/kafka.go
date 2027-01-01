package kit

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"
)

const (
	readerRetryDelay = 5 * time.Second
	// How long the reader waits for a message before checking that Kafka is still there.
	quietTime = 10 * time.Second
)

// Reader reads a Kafka topic from its first message. Kafka remembers where each group has stopped
// (docs/adr/0015-lecteurs-kafka.md).
type Reader struct {
	client *kgo.Client
	topic  string
	// Handle returns nil when the message is dealt with. It has 30 seconds, and can get the same
	// message twice.
	handle func(context.Context, Message) error
}

// NewReader reads the address of Kafka from the environment. The group has the name of the service.
func NewReader(service, topic string, handle func(context.Context, Message) error, more ...kgo.Opt) (Reader, error) {
	broker, err := Env("KAFKA_BROKER")
	if err != nil {
		return Reader{}, err
	}
	options := []kgo.Opt{
		kgo.SeedBrokers(broker),
		kgo.ConsumerGroup(service),
		kgo.ConsumeTopics(topic),
		// A new group starts with the first message, not with the next one.
		kgo.ConsumeResetOffset(kgo.NewOffset().AtStart()),
		// We say ourselves that a message is dealt with, once it is.
		kgo.DisableAutoCommit(),
		// Kafka shares the partitions between the readers of a group. A partition must not change hands
		// while we deal with one of its messages: Run says when it can.
		kgo.BlockRebalanceOnPoll(),
		// Without it, a topic that does not exist gives no error.
		kgo.KeepRetryableFetchErrors(),
	}
	client, err := kgo.NewClient(append(options, more...)...)
	if err != nil {
		return Reader{}, fmt.Errorf("open Kafka: %w", err)
	}
	return Reader{client: client, topic: topic, handle: handle}, nil
}

// Run reads messages one at a time until ctx is cancelled, for example by SIGTERM. The message in
// progress is finished first. The client connects again by itself.
func (r Reader) Run(ctx context.Context) {
	defer r.close()
	slog.Info("reading messages", "topic", r.topic)
	for ctx.Err() == nil {
		record, err := r.next(ctx)
		if ctx.Err() != nil {
			return
		}
		failed := err != nil
		if failed {
			slog.Warn("not reading messages, trying again", "topic", r.topic, "error", err)
		} else if record != nil {
			failed = !r.process(ctx, record)
		}
		r.client.AllowRebalance()
		if failed {
			pause(ctx, readerRetryDelay)
		}
	}
}

// close leaves the group, so that the next start does not wait for its place. Without a time limit, it
// would last half a minute when Kafka is down.
func (r Reader) close() {
	ctx, cancel := context.WithTimeout(context.Background(), connectTimeout)
	defer cancel()
	r.client.AllowRebalance() // otherwise it cannot leave, and waits forever
	if err := r.client.LeaveGroupContext(ctx); err != nil {
		slog.Warn("could not leave the group", "topic", r.topic, "error", err)
	}
	r.client.Close()
}

// next returns nil if there is nothing to read for now.
func (r Reader) next(ctx context.Context) (*kgo.Record, error) {
	pollCtx, cancel := context.WithTimeout(ctx, quietTime)
	defer cancel()
	fetches := r.client.PollRecords(pollCtx, 1)
	if records := fetches.Records(); len(records) > 0 {
		return records[0], nil
	}
	if err := fetches.Err(); err != nil && !errors.Is(err, context.DeadlineExceeded) {
		return nil, err
	}
	// Silence can also mean that Kafka is down: the client does not say it.
	pingCtx, cancelPing := context.WithTimeout(ctx, connectTimeout)
	defer cancelPing()
	return nil, r.client.Ping(pingCtx)
}

// process gives the message to the handler, then tells Kafka. If one of them fails, the same message
// will be read again: the next ones of its partition wait, so their order is kept. If the partition went to another reader in the
// meantime, that one reads it. Only an unreadable message is skipped. It stays in Kafka, to be read
// again once the code is fixed.
func (r Reader) process(ctx context.Context, record *kgo.Record) (done bool) {
	defer func() {
		if !done {
			r.client.SetOffsets(map[string]map[int32]kgo.EpochOffset{
				record.Topic: {record.Partition: {Epoch: record.LeaderEpoch, Offset: record.Offset}},
			})
		}
	}()
	if err := r.try(ctx, record); err != nil && !errors.Is(err, ErrUnreadable) {
		return false
	}
	commitCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), connectTimeout)
	defer cancel()
	if err := r.client.CommitRecords(commitCtx, record); err != nil {
		slog.Warn("Kafka did not get our position, reading this message again",
			"topic", r.topic, "partition", record.Partition, "offset", record.Offset, "error", err)
		return false
	}
	return true
}

func (r Reader) try(ctx context.Context, record *kgo.Record) error {
	var parent string
	for _, header := range record.Headers {
		if header.Key == "traceparent" {
			parent = string(header.Value)
		}
	}
	message, err := decode(record.Value)
	// SIGTERM must not interrupt a message in progress.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), handleTimeout)
	defer cancel()
	ctx, span := continueTrace(ctx, "read "+message.Type, parent)
	defer span.End()
	if err == nil {
		err = r.handle(ctx, message)
	}
	if err == nil {
		return nil
	}
	markFailed(span, err)
	log := Log(ctx).With("message_id", message.ID, "type", message.Type, "topic", r.topic, "partition", record.Partition, "offset", record.Offset, "error", err)
	if errors.Is(err, ErrUnreadable) {
		log.Error("message skipped: unreadable")
	} else {
		log.Warn("message failed, trying again")
	}
	return err
}

func pause(ctx context.Context, duration time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(duration):
	}
}
