package main

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/twmb/franz-go/pkg/kgo"
)

// kafkaRelay publishes the messages that have a topic. It has its own loop: Kafka can be down
// without blocking RabbitMQ, and the other way round.
type kafkaRelay struct {
	store  store
	client *kgo.Client
}

// newKafkaClient does not connect yet. The client connects when it is used, and again by itself.
func newKafkaClient(address string, more ...kgo.Opt) (*kgo.Client, error) {
	options := []kgo.Opt{
		kgo.SeedBrokers(address),
		// Without it, a message already sent waits for its answer forever, even after stepTimeout.
		kgo.AllowIdempotentProduceCancellation(),
	}
	client, err := kgo.NewClient(append(options, more...)...)
	if err != nil {
		return nil, fmt.Errorf("open Kafka: %w", err)
	}
	return client, nil
}

// run publishes messages until ctx is cancelled, for example by SIGTERM.
func (r kafkaRelay) run(ctx context.Context) {
	slog.Info("publishing messages to Kafka")
	for ctx.Err() == nil {
		if err := r.publishUnsent(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("not publishing to Kafka, trying again", "error", err)
			sleep(ctx, longPause)
		} else {
			sleep(ctx, pause)
		}
	}
}

// publishUnsent makes one round of the outbox. It stops at the first failure: if the next messages
// left, a reader could see that an order is confirmed before it is created.
func (r kafkaRelay) publishUnsent(ctx context.Context) error {
	readCtx, cancel := context.WithTimeout(ctx, stepTimeout)
	defer cancel()
	messages, err := r.store.unsentToKafka(readCtx)
	if err != nil {
		return err
	}
	if len(messages) == 0 {
		return nil
	}
	// Publishing would only say "deadline exceeded". This says why: wrong address, connection refused...
	if err := r.client.Ping(readCtx); err != nil {
		return err
	}
	for _, message := range messages {
		if ctx.Err() != nil {
			return nil // SIGTERM: the rest will leave after the restart
		}
		if err := r.publish(ctx, message); err != nil {
			return fmt.Errorf("message %s (%s, traceparent %s): %w", message.ID, message.RoutingKey, message.Traceparent, err)
		}
		slog.Info("message sent", "message_id", message.ID, "type", message.RoutingKey, "topic", message.Topic, "traceparent", message.Traceparent)
	}
	return nil
}

// publish sends a message, waits until Kafka has it, and only then marks it as sent.
func (r kafkaRelay) publish(ctx context.Context, message outboxRow) error {
	// SIGTERM must not interrupt a message in progress.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), stepTimeout)
	defer cancel()
	record := &kgo.Record{
		Topic:   message.Topic,
		Key:     []byte(message.Key), // Kafka keeps the order of the messages that have the same key
		Value:   message.Payload,
		Headers: []kgo.RecordHeader{{Key: "traceparent", Value: []byte(message.Traceparent)}},
	}
	if err := r.client.ProduceSync(ctx, record).FirstErr(); err != nil {
		return fmt.Errorf("publish to %s: %w", message.Topic, err)
	}
	return r.store.markSent(ctx, message.ID)
}
