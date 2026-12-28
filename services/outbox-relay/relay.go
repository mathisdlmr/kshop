package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	kit "github.com/mathisdlmr/kshop/packages/go-kit"
)

const (
	pause = 500 * time.Millisecond
	// After a failure, so as not to fill the logs with the same line.
	longPause = 5 * time.Second
	// For one read of the outbox, or one message.
	stepTimeout  = 10 * time.Second
	closeTimeout = 5 * time.Second
)

// errNotDelivered concerns one message only: the next ones can still leave.
var errNotDelivered = errors.New("not delivered")

// relay publishes to RabbitMQ the messages that have no topic. kafka.go does the others.
type relay struct {
	store     store
	rabbitURL string
}

// run publishes messages until ctx is cancelled, for example by SIGTERM. If RabbitMQ or the
// database is lost, it starts again after 5 seconds.
func (r relay) run(ctx context.Context) {
	for ctx.Err() == nil {
		if err := r.connectAndPublish(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("not publishing messages, trying again", "error", err)
			sleep(ctx, longPause)
		}
	}
}

func (r relay) connectAndPublish(ctx context.Context) error {
	connection, channel, err := kit.Connect(r.rabbitURL)
	if err != nil {
		return err
	}
	// Without a deadline, it would wait forever when RabbitMQ is short of memory: it stops reading.
	defer func() { connection.CloseDeadline(time.Now().Add(closeTimeout)) }()
	// RabbitMQ will confirm each message.
	if err := channel.Confirm(false); err != nil {
		return fmt.Errorf("ask for confirmations: %w", err)
	}
	returns := channel.NotifyReturn(make(chan amqp.Return, 1))
	slog.Info("publishing messages")

	for ctx.Err() == nil {
		if connection.IsClosed() {
			return errors.New("the connection to RabbitMQ is closed")
		}
		allSent, err := r.publishUnsent(ctx, channel, returns)
		if err != nil {
			return err
		}
		if allSent {
			sleep(ctx, pause)
		} else {
			sleep(ctx, longPause)
		}
	}
	return nil
}

// publishUnsent makes one round of the outbox. It returns false if a message could not be delivered:
// that one stays in the outbox for the next round.
func (r relay) publishUnsent(ctx context.Context, channel *amqp.Channel, returns <-chan amqp.Return) (bool, error) {
	readCtx, cancel := context.WithTimeout(ctx, stepTimeout)
	defer cancel()
	messages, err := r.store.unsentToRabbitMQ(readCtx)
	if err != nil {
		return false, err
	}
	blocked := 0
	var lastError error
	for _, message := range messages {
		if ctx.Err() != nil {
			break // SIGTERM: the rest will leave after the restart
		}
		err := r.publish(ctx, channel, returns, message)
		if err != nil {
			err = fmt.Errorf("message %s (%s, traceparent %s): %w", message.ID, message.RoutingKey, message.Traceparent, err)
		}
		if errors.Is(err, errNotDelivered) {
			blocked++
			lastError = err
			continue
		}
		if err != nil {
			return false, err
		}
		slog.Info("message sent", "message_id", message.ID, "type", message.RoutingKey, "traceparent", message.Traceparent)
	}
	if blocked > 0 {
		// One line for all of them: they can be many, and come back at every round.
		slog.Warn("messages stay in the outbox, trying again", "count", blocked, "last_error", lastError)
	}
	return blocked == 0, nil
}

// publish sends a message, waits for RabbitMQ, and only then marks it as sent. If the relay stops in
// between, the message leaves twice: its consumer ignores the second one.
func (r relay) publish(ctx context.Context, channel *amqp.Channel, returns <-chan amqp.Return, message outboxRow) error {
	// SIGTERM must not interrupt a message in progress.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), stepTimeout)
	defer cancel()

	// The true is "mandatory": a message that no queue wants comes back in returns. Without it,
	// RabbitMQ confirms the message and throws it away.
	confirmation, err := channel.PublishWithDeferredConfirmWithContext(ctx, kit.Exchange, message.RoutingKey, true, false,
		amqp.Publishing{
			MessageId:    message.ID.String(),
			ContentType:  "application/json",
			DeliveryMode: amqp.Persistent,
			Body:         message.Payload,
			Headers:      amqp.Table{"traceparent": message.Traceparent}, // the consumer continues the trace
		})
	if err != nil {
		return fmt.Errorf("publish: %w", err)
	}
	accepted, err := confirmation.WaitContext(ctx)
	if err != nil {
		return fmt.Errorf("wait for the confirmation: %w", err)
	}
	if !accepted {
		return fmt.Errorf("%w: not confirmed by RabbitMQ", errNotDelivered)
	}
	// A returned message is confirmed too, but it always comes back before its confirmation.
	select {
	case returned := <-returns:
		return fmt.Errorf("%w: %s, has its consumer ever started?", errNotDelivered, returned.ReplyText)
	default:
	}
	return r.store.markSent(ctx, message.ID)
}

func sleep(ctx context.Context, duration time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(duration):
	}
}
