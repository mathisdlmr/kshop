// Package kit is shared by the Go services. It holds no business rule.
package kit

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"
)

const (
	exchange       = "kshop"
	connectTimeout = 5 * time.Second
	reconnectDelay = 5 * time.Second
	handleTimeout  = 30 * time.Second
)

// ErrUnreadable is returned by a handler for a message that no retry can fix.
var ErrUnreadable = errors.New("unreadable message")

// Message is the envelope of every message (docs/specs/02-messages.md).
type Message struct {
	ID         string          `json:"id"`
	Type       string          `json:"type"`
	Version    int             `json:"version"`
	OccurredAt time.Time       `json:"occurred_at"`
	Data       json.RawMessage `json:"data"`
}

// Consumer describes what a service receives.
type Consumer struct {
	URL     string
	Service string   // name of the queue; the DLQ is <service>.dlq
	Types   []string // types of message to receive
	// A message that fails waits RetryMin, then twice as long, three times... up to RetryMax.
	RetryMin, RetryMax time.Duration
	// Handle returns nil when the message is dealt with, even if the answer is a refusal.
	Handle func(context.Context, Message) error
}

// Run receives messages one at a time until ctx is cancelled, for example by SIGTERM. The message
// in progress is finished first. If the connection is lost, it tries again every 5 seconds.
func (c Consumer) Run(ctx context.Context) {
	for {
		err := c.consume(ctx)
		if ctx.Err() != nil {
			return
		}
		slog.Warn("RabbitMQ connection lost, trying again", "queue", c.Service, "error", err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(reconnectDelay):
		}
	}
}

func (c Consumer) consume(ctx context.Context) error {
	connection, err := amqp.DialConfig(c.URL, amqp.Config{
		Heartbeat: 10 * time.Second,
		Dial:      amqp.DefaultDial(connectTimeout),
	})
	if err != nil {
		return fmt.Errorf("connect: %w", err)
	}
	defer connection.Close()
	channel, err := connection.Channel()
	if err != nil {
		return fmt.Errorf("open channel: %w", err)
	}
	if err := c.declare(channel); err != nil {
		return err
	}
	if err := channel.Qos(1, 0, false); err != nil {
		return fmt.Errorf("set prefetch: %w", err)
	}
	deliveries, err := channel.Consume(c.Service, c.Service, false, false, false, false, nil)
	if err != nil {
		return fmt.Errorf("consume %s: %w", c.Service, err)
	}
	slog.Info("receiving messages", "queue", c.Service)

	// Asks RabbitMQ to stop sending. It then closes deliveries, which ends the loop below.
	stop := context.AfterFunc(ctx, func() { channel.Cancel(c.Service, false) })
	defer stop()
	for delivery := range deliveries {
		if err := c.process(ctx, delivery); err != nil {
			return err
		}
	}
	return errors.New("no more deliveries")
}

// declare creates the queue, its DLQ and the bindings. Only the consumer does it.
func (c Consumer) declare(channel *amqp.Channel) error {
	if err := channel.ExchangeDeclare(exchange, "direct", true, false, false, false, nil); err != nil {
		return fmt.Errorf("declare exchange: %w", err)
	}
	dlq := c.Service + ".dlq"
	_, err := channel.QueueDeclare(dlq, true, false, false, false, amqp.Table{"x-queue-type": "quorum"})
	if err != nil {
		return fmt.Errorf("declare %s: %w", dlq, err)
	}
	// Each argument is explained in docs/specs/02-messages.md.
	_, err = channel.QueueDeclare(c.Service, true, false, false, false, amqp.Table{
		"x-queue-type":              "quorum",
		"x-delivery-limit":          5,
		"x-dead-letter-exchange":    "",
		"x-dead-letter-routing-key": dlq,
		"x-dead-letter-strategy":    "at-least-once",
		"x-overflow":                "reject-publish",
		"x-delayed-retry-type":      "all",
		"x-delayed-retry-min":       c.RetryMin.Milliseconds(),
		"x-delayed-retry-max":       c.RetryMax.Milliseconds(),
	})
	if err != nil {
		return fmt.Errorf("declare %s: %w", c.Service, err)
	}
	for _, messageType := range c.Types {
		if err := channel.QueueBind(c.Service, messageType, exchange, false, nil); err != nil {
			return fmt.Errorf("bind %s: %w", messageType, err)
		}
	}
	return nil
}

// process gives the message to the handler, then tells RabbitMQ what to do with it. There are three
// outcomes. Never use Nack: it does not count the attempts, so the message would loop (ADR 0005).
func (c Consumer) process(ctx context.Context, delivery amqp.Delivery) error {
	message, err := decode(delivery.Body)
	log := slog.With("message_id", message.ID, "type", delivery.RoutingKey)
	if err == nil {
		// SIGTERM must not interrupt a message in progress.
		handleCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), handleTimeout)
		err = c.Handle(handleCtx, message)
		cancel()
	}

	switch {
	case err == nil:
		return delivery.Ack(false)
	case errors.Is(err, ErrUnreadable):
		log.Error("message sent to the DLQ", "error", err)
		return delivery.Reject(false)
	default:
		log.Warn("message failed, RabbitMQ will retry or send it to the DLQ", "error", err)
		return delivery.Reject(true)
	}
}

func decode(body []byte) (Message, error) {
	var message Message
	if err := json.Unmarshal(body, &message); err != nil {
		return message, fmt.Errorf("%w: %w", ErrUnreadable, err)
	}
	if message.ID == "" || message.Type == "" {
		return message, fmt.Errorf("%w: id or type is missing", ErrUnreadable)
	}
	return message, nil
}
