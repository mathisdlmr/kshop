import { setTimeout as sleep } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import type { Span } from '@opentelemetry/api';
import { type Channel, connect, type ConsumeMessage } from 'amqplib';
import { env, envNumber } from './env.js';
import { isUuid } from './errors.js';
import { continueTrace, markFailed } from './tracing.js';

// The same thing as packages/go-kit/rabbitmq.go, for the NestJS services.

// Receives every message, and copies it to the queues that asked for its type.
const EXCHANGE = 'kshop';
const CONNECT_TIMEOUT_MS = 5_000;
const RECONNECT_DELAY_MS = 5_000;
const CLOSE_TIMEOUT_MS = 5_000;
const MAX_RETRIES = 5;
const logger = new Logger('rabbitmq');

// To throw for a message that no retry can fix.
export class UnreadableError extends Error {}

// The envelope of every message (docs/specs/02-messages.md).
export interface Message {
  id: string;
  type: string;
  data: Record<string, unknown>;
}

// Receives the messages of a service, one at a time. `handle` returns when the message is dealt
// with, even if the answer is a refusal. If it throws, the message is retried, then goes to the DLQ.
// Each call that `handle` makes must have a timeout: nothing here interrupts it.
export class Consumer {
  private readonly url = brokerUrl();
  // A message that fails waits retryMin, then twice as long, three times... up to retryMax.
  private readonly retryMin = envNumber('RETRY_MIN_MS');
  private readonly retryMax = envNumber('RETRY_MAX_MS');
  private readonly stopping = new AbortController();
  private running = Promise.resolve();

  constructor(
    private readonly service: string, // name of the queue; the DLQ is <service>.dlq
    private readonly types: string[], // types of message to receive
    private readonly handle: (message: Message) => Promise<void>,
  ) {}

  start() {
    this.running = this.run();
  }

  // Finishes the message in progress first.
  async stop() {
    this.stopping.abort();
    await this.running;
  }

  // If the connection is lost, tries again every 5 seconds.
  private async run() {
    const { signal } = this.stopping;
    while (!signal.aborted) {
      const reason = await this.consume(signal).catch((error) => error);
      if (signal.aborted) return;
      logger.warn(`not receiving messages, trying again: ${reason}`, { queue: this.service });
      await sleep(RECONNECT_DELAY_MS, undefined, { signal }).catch(() => {}); // stopped: no wait
    }
  }

  // Receives messages until the connection is lost or the service stops. Returns the reason.
  private async consume(signal: AbortSignal) {
    const connection = await connect(this.url, { timeout: CONNECT_TIMEOUT_MS });
    let reason: unknown = 'connection closed';
    // Without these listeners, Node.js would stop the service on the first error.
    connection.on('error', (error) => (reason = error));
    try {
      const channel = await connection.createChannel();
      channel.on('error', (error) => (reason = error));
      await this.declare(channel);
      await channel.prefetch(1);

      let current = Promise.resolve();
      const ended = new Promise<void>((resolve) => {
        channel.on('close', resolve);
        channel.on('cancel', () => {
          reason = 'the queue was deleted';
          resolve();
        });
        signal.addEventListener('abort', () => resolve(), { once: true });
        if (signal.aborted) resolve(); // stopped while connecting: the event is already past
      });
      const { consumerTag } = await channel.consume(this.service, (delivery) => {
        if (delivery) current = this.traceAndProcess(channel, delivery);
      });
      logger.log('receiving messages', { queue: this.service });

      await ended;
      // RabbitMQ stops sending, then the last message can finish, even if RabbitMQ did not answer.
      if (signal.aborted) await channel.cancel(consumerTag).catch(() => {});
      await current;
      return reason;
    } finally {
      // Closing waits for an answer, which may never come.
      const timeout = sleep(CLOSE_TIMEOUT_MS, undefined, { ref: false });
      await Promise.race([connection.close().catch(() => {}), timeout]);
    }
  }

  // Creates the exchange, the queue, its DLQ and the bindings. They survive a restart of RabbitMQ.
  private async declare(channel: Channel) {
    const dlq = `${this.service}.dlq`;
    await channel.assertExchange(EXCHANGE, 'direct');
    await channel.assertQueue(dlq, { arguments: { 'x-queue-type': 'quorum' } });
    // Each argument is explained in docs/specs/02-messages.md.
    await channel.assertQueue(this.service, {
      arguments: {
        'x-queue-type': 'quorum',
        'x-delivery-limit': MAX_RETRIES,
        'x-dead-letter-exchange': '',
        'x-dead-letter-routing-key': dlq,
        'x-dead-letter-strategy': 'at-least-once',
        'x-overflow': 'reject-publish',
        'x-delayed-retry-type': 'all',
        'x-delayed-retry-min': this.retryMin,
        'x-delayed-retry-max': this.retryMax,
      },
    });
    for (const type of this.types) await channel.bindQueue(this.service, EXCHANGE, type);
  }

  // The span covers the logs too, so that they have a trace_id.
  private traceAndProcess(channel: Channel, delivery: ConsumeMessage) {
    const parent = delivery.properties.headers?.traceparent;
    return continueTrace(`receive ${delivery.fields.routingKey}`, parent, async (span) => {
      await this.process(channel, delivery, span);
      span.end();
    });
  }

  // Gives the message to the handler, then tells RabbitMQ what to do with it. There are three
  // outcomes. Never use nack: it does not count the attempts, so the message would loop (ADR 0005).
  private async process(channel: Channel, delivery: ConsumeMessage, span: Span) {
    // RabbitMQ counts the failed attempts. The first time, the header is absent, or it is an old count
    // if a person moved the message from the DLQ.
    const count = delivery.properties.headers?.['x-delivery-count'];
    const failures = delivery.fields.redelivered ? Number(count ?? 0) : 0;
    const type = delivery.fields.routingKey;
    const fields: Record<string, unknown> = { queue: this.service, type, attempt: failures + 1 };
    let answer = () => channel.ack(delivery);
    try {
      const message = decode(delivery.content);
      fields.message_id = message.id;
      fields.type = message.type; // the routing key is another one if a person moved the message
      await this.handle(message);
    } catch (error) {
      markFailed(span, error);
      const retry = !(error instanceof UnreadableError);
      answer = () => channel.reject(delivery, retry);
      if (!retry) logger.error(`message sent to the DLQ, unreadable: ${error}`, fields);
      else if (failures >= MAX_RETRIES)
        logger.error(`message sent to the DLQ, too many attempts: ${error}`, fields);
      else logger.warn(`message failed, it will be retried: ${error}`, fields);
    }
    try {
      answer();
    } catch (error) {
      // The connection was lost meanwhile.
      logger.warn(`no answer sent, RabbitMQ will deliver the message again: ${error}`, fields);
    }
  }
}

export function decode(content: Buffer): Message {
  let message: Partial<Message> | null;
  try {
    message = JSON.parse(content.toString());
  } catch (error) {
    throw new UnreadableError(`${error}`);
  }
  const { id, type, data } = message ?? {};
  if (!isUuid(id) || !type || typeof data !== 'object' || !data) {
    throw new UnreadableError('id is not a UUID, or type or data is missing');
  }
  return { id, type, data };
}

function brokerUrl() {
  // amqplib would silently replace a malformed URL with default values. The error of URL contains
  // the password: do not log it.
  if (!URL.canParse(env('RABBITMQ_URL'))) {
    throw new Error('invalid RABBITMQ_URL: special characters in the password must be encoded');
  }
  const url = new URL(env('RABBITMQ_URL'));
  url.searchParams.set('heartbeat', '10'); // a dead connection is noticed within 20 seconds
  return url.href;
}
