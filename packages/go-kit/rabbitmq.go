// Package kit is shared by the Go services. It holds no business rule.
package kit

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"
	amqp "github.com/rabbitmq/amqp091-go"
)

// Exchange receives every message, and copies it to the queues that asked for its type.
const Exchange = "kshop"

const (
	connectTimeout = 5 * time.Second
	reconnectDelay = 5 * time.Second
	handleTimeout  = 30 * time.Second
	maxRetries     = 5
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
	// Handle returns nil when the message is dealt with, even if the answer is a refusal. It has
	// 30 seconds: it must pass its context to every call.
	Handle func(context.Context, Message) error
}

// NewConsumer reads the address of RabbitMQ and the retry delays from the environment.
func NewConsumer(service string, types []string, handle func(context.Context, Message) error) (Consumer, error) {
	url, err := Env("RABBITMQ_URL")
	if err != nil {
		return Consumer{}, err
	}
	retryMin, err := EnvNumber("RETRY_MIN_MS")
	if err != nil {
		return Consumer{}, err
	}
	retryMax, err := EnvNumber("RETRY_MAX_MS")
	if err != nil {
		return Consumer{}, err
	}
	return Consumer{
		URL: url, Service: service, Types: types, Handle: handle,
		RetryMin: time.Duration(retryMin) * time.Millisecond,
		RetryMax: time.Duration(retryMax) * time.Millisecond,
	}, nil
}

// Run receives messages one at a time until ctx is cancelled, for example by SIGTERM. The message
// in progress is finished first. If the connection is lost, it tries again every 5 seconds.
func (c Consumer) Run(ctx context.Context) {
	for {
		err := c.consume(ctx)
		if ctx.Err() != nil {
			return
		}
		slog.Warn("not receiving messages, trying again", "queue", c.Service, "error", err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(reconnectDelay):
		}
	}
}

// Connect opens a connection, and creates the exchange if it does not exist. Closing the connection
// also closes the channel.
func Connect(url string) (*amqp.Connection, *amqp.Channel, error) {
	// The error of the library contains the URL, so the password.
	if _, err := amqp.ParseURI(url); err != nil {
		return nil, nil, errors.New("invalid RabbitMQ URL: special characters in the password must be percent-encoded")
	}
	connection, err := amqp.DialConfig(url, amqp.Config{
		Heartbeat: 10 * time.Second,
		Dial:      amqp.DefaultDial(connectTimeout),
	})
	if err != nil {
		return nil, nil, fmt.Errorf("connect: %w", err)
	}
	channel, err := connection.Channel()
	if err != nil {
		connection.Close()
		return nil, nil, fmt.Errorf("open channel: %w", err)
	}
	// The first true: it survives a restart of RabbitMQ.
	if err := channel.ExchangeDeclare(Exchange, "direct", true, false, false, false, nil); err != nil {
		connection.Close()
		return nil, nil, fmt.Errorf("declare exchange: %w", err)
	}
	return connection, channel, nil
}

func (c Consumer) consume(ctx context.Context) error {
	connection, channel, err := Connect(c.URL)
	if err != nil {
		return err
	}
	defer connection.Close()
	if err := c.declare(channel); err != nil {
		return err
	}
	if err := channel.Qos(1, 0, false); err != nil {
		return fmt.Errorf("set prefetch: %w", err)
	}
	// The first false: we acknowledge each message ourselves, once it is dealt with.
	deliveries, err := channel.Consume(c.Service, c.Service, false, false, false, false, nil)
	if err != nil {
		return fmt.Errorf("consume %s: %w", c.Service, err)
	}
	slog.Info("receiving messages", "queue", c.Service)

	// When ctx is cancelled, this asks RabbitMQ to stop sending, while the loop below goes on. Then
	// deliveries is closed, which ends the loop.
	stop := context.AfterFunc(ctx, func() { channel.Cancel(c.Service, false) })
	defer stop()
	for delivery := range deliveries {
		if err := c.process(ctx, delivery); err != nil {
			return err
		}
	}
	return errors.New("no more deliveries")
}

// declare creates the queue, its DLQ and the bindings. Only the consumer does it. The first true of
// each call makes the queue survive a restart of RabbitMQ.
func (c Consumer) declare(channel *amqp.Channel) error {
	dlq := c.Service + ".dlq"
	_, err := channel.QueueDeclare(dlq, true, false, false, false, amqp.Table{"x-queue-type": "quorum"})
	if err != nil {
		return fmt.Errorf("declare %s: %w", dlq, err)
	}
	// Each argument is explained in docs/specs/02-messages.md.
	_, err = channel.QueueDeclare(c.Service, true, false, false, false, amqp.Table{
		"x-queue-type":              "quorum",
		"x-delivery-limit":          maxRetries,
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
		if err := channel.QueueBind(c.Service, messageType, Exchange, false, nil); err != nil {
			return fmt.Errorf("bind %s: %w", messageType, err)
		}
	}
	return nil
}

// process gives the message to the handler, then tells RabbitMQ what to do with it. There are three
// outcomes. Never use Nack: it does not count the attempts, so the message would loop (ADR 0005).
func (c Consumer) process(ctx context.Context, delivery amqp.Delivery) error {
	// Empty if the message was sent outside a trace: a new one starts.
	parent, _ := delivery.Headers["traceparent"].(string)
	ctx, span := continueTrace(ctx, "receive "+delivery.RoutingKey, parent)
	defer span.End()
	message, err := decode(delivery.Body)
	// RabbitMQ counts the failed attempts. The first time, the header is absent, or it is an old count
	// if a person moved the message from the DLQ.
	var failures int64
	if delivery.Redelivered {
		failures, _ = delivery.Headers["x-delivery-count"].(int64)
	}
	log := Log(ctx).With("message_id", message.ID, "type", message.Type, "queue", c.Service, "attempt", failures+1)
	if err == nil {
		// SIGTERM must not interrupt a message in progress.
		handleCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), handleTimeout)
		err = c.Handle(handleCtx, message)
		cancel()
	}

	if err != nil {
		markFailed(span, err)
	}
	var answerErr error
	switch {
	case err == nil:
		answerErr = delivery.Ack(false)
	case errors.Is(err, ErrUnreadable):
		log.Error("message sent to the DLQ: unreadable", "error", err)
		answerErr = delivery.Reject(false)
	case failures >= maxRetries:
		log.Error("message sent to the DLQ: too many attempts", "error", err)
		answerErr = delivery.Reject(true)
	default:
		log.Warn("message failed, it will be retried", "error", err)
		answerErr = delivery.Reject(true)
	}
	if answerErr != nil {
		log.Warn("RabbitMQ did not get our answer, it will deliver the message again", "error", answerErr)
	}
	return answerErr
}

func decode(body []byte) (Message, error) {
	var message Message
	if err := json.Unmarshal(body, &message); err != nil {
		return message, fmt.Errorf("%w: %w", ErrUnreadable, err)
	}
	id, err := uuid.Parse(message.ID)
	if err != nil || message.Type == "" {
		return message, fmt.Errorf("%w: id is not a UUID or type is missing", ErrUnreadable)
	}
	message.ID = id.String() // Parse accepts other forms that PostgreSQL refuses
	return message, nil
}
