import 'reflect-metadata';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { Logger } from '@nestjs/common';
import { RabbitMQContainer, type StartedRabbitMQContainer } from '@testcontainers/rabbitmq';
import { type Channel, type ChannelModel, connect } from 'amqplib';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { startTracing, traceparent } from './tracing.js';
import { Consumer, decode, type Message, UnreadableError } from './rabbitmq.js';

// The same tests as packages/go-kit/rabbitmq_test.go, with a real RabbitMQ.
let broker: StartedRabbitMQContainer;
let connection: ChannelModel;
let channel: Channel;

beforeAll(async () => {
  Logger.overrideLogger(false);
  broker = await new RabbitMQContainer('rabbitmq:4.4.2-management').start();
  process.env.RABBITMQ_URL = broker.getAmqpUrl().replace('amqp://', 'amqp://guest:guest@');
  process.env.RETRY_MIN_MS = '50';
  process.env.RETRY_MAX_MS = '1000';
});

afterAll(() => broker?.stop());

beforeEach(async () => {
  connection = await connect(process.env.RABBITMQ_URL!);
  connection.on('error', () => {}); // one test cuts every connection
  channel = await connection.createChannel();
  channel.on('error', () => {});
});

let consumer: Consumer | undefined;
let queue: string;

afterEach(async () => {
  await consumer?.stop();
  await connection.close().catch(() => {});
});

// Runs a consumer with its own queue, and waits until it receives messages.
async function start(name: string, handle: (message: Message) => Promise<void>) {
  queue = name;
  consumer = new Consumer(name, [name], handle);
  consumer.start();
  await vi.waitFor(() => expect(consumerCount()).resolves.toBe(1), WAIT);
}

const WAIT = { timeout: 15_000, interval: 100 };
const VALID = '{"id":"0193f0a2-7c20-7000-8000-000000000001","type":"x","version":1,"data":{}}';

const publish = (body = VALID) => channel.publish('kshop', queue, Buffer.from(body));
const waiting = async (name: string) => (await channel.checkQueue(name)).messageCount;

// Asks on a separate channel: RabbitMQ closes it if the queue does not exist yet.
async function consumerCount() {
  const probe = await connection.createChannel();
  probe.on('error', () => {});
  const { consumerCount } = await probe.checkQueue(queue);
  await probe.close();
  return consumerCount;
}

test('a message that always fails is tried 6 times, then goes to the DLQ', async () => {
  const handle = vi.fn().mockRejectedValue(new Error('database is down'));
  await start('fails', handle);
  const begin = Date.now();
  publish();
  await vi.waitFor(() => expect(waiting('fails.dlq')).resolves.toBe(1), WAIT);
  expect(Date.now() - begin).toBeGreaterThan(750); // 50 + 100 + 150 + 200 + 250 ms
  expect(handle).toHaveBeenCalledTimes(6);
});

test('a message that fails once is retried, then acknowledged', async () => {
  const handle = vi.fn().mockResolvedValue(undefined).mockRejectedValueOnce(new Error('down'));
  await start('fails-once', handle);
  publish();
  await vi.waitFor(() => expect(handle).toHaveBeenCalledTimes(2), WAIT);
  await consumer!.stop();
  expect(await waiting('fails-once')).toBe(0);
  expect(await waiting('fails-once.dlq')).toBe(0);
});

test('a message moved from the DLQ starts again at attempt 1', async () => {
  const warn = vi.spyOn(Logger.prototype, 'warn');
  const error = vi.spyOn(Logger.prototype, 'error');
  await start('moved', vi.fn().mockRejectedValue(new Error('database is down')));
  // "Move messages" keeps the headers, so the count of the first 6 attempts.
  channel.publish('kshop', queue, Buffer.from(VALID), { headers: { 'x-delivery-count': 6 } });
  await vi.waitFor(() => expect(waiting('moved.dlq')).resolves.toBe(1), WAIT);
  const attempts = (spy: typeof warn) => spy.mock.calls.map(([, fields]) => fields.attempt);
  expect(attempts(warn)).toEqual([1, 2, 3, 4, 5]);
  expect(attempts(error)).toEqual([6]);
  vi.restoreAllMocks();
});

test('a message continues the trace of its sender', async () => {
  let sentTraces = ''; // only a finished span is sent
  const collector = createServer(async (request, response) => {
    for await (const chunk of request) sentTraces += chunk;
    response.end('{}');
  });
  await new Promise<void>((resolve) => collector.listen(0, '127.0.0.1', resolve));
  const { port } = collector.address() as AddressInfo;
  vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', `http://127.0.0.1:${port}`);
  const provider = startTracing('test');
  let seen: string | undefined;
  await start('traced', async () => {
    await sleep(10);
    seen = traceparent();
  });
  const trace = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';
  channel.publish('kshop', queue, Buffer.from(VALID), { headers: { traceparent: trace } });
  await vi.waitFor(() => expect(seen).toContain('0af7651916cd43dd8448eb211c80319c'), WAIT);
  expect(seen).not.toBe(trace); // a new span
  await consumer!.stop();
  await provider.shutdown();
  expect(sentTraces).toContain('"name":"receive traced"');
  collector.close();
  vi.unstubAllEnvs();
});

test('an unreadable message goes straight to the DLQ', async () => {
  const handle = vi.fn().mockRejectedValue(new UnreadableError('unknown type'));
  await start('unreadable', handle);
  const noData = '{"id":"0193f0a2-7c20-7000-8000-000000000001","type":"x"}';
  for (const body of ['not json', 'null', '{"id":"1","type":"x","data":{}}', noData, VALID]) {
    publish(body);
  }
  await vi.waitFor(() => expect(waiting('unreadable.dlq')).resolves.toBe(5), WAIT);
  expect(handle).toHaveBeenCalledTimes(1); // only the last one has a valid envelope
});

test('messages are handled one at a time, and stopping finishes the current one', async () => {
  let running = 0;
  let finished = 0;
  await start('stop', async () => {
    expect(++running).toBe(1);
    await sleep(300);
    running--;
    finished++;
  });
  publish();
  publish();
  await vi.waitFor(() => expect(running).toBe(1), { timeout: 5_000, interval: 5 });
  await consumer!.stop();
  expect(running).toBe(0);
  expect(finished).toBe(1);
  expect(await waiting('stop')).toBe(1); // the other message waits for the next start
});

test.each([0, 10, 50])('stops even %i ms after its start, while connecting', async (delay) => {
  consumer = new Consumer('early-stop', ['early-stop'], async () => {});
  consumer.start();
  await sleep(delay);
  const stopped = consumer.stop().then(() => 'stopped');
  expect(await Promise.race([stopped, sleep(3_000, 'stuck')])).toBe('stopped');
});

test('receives messages again after a lost connection', async () => {
  const handle = vi.fn().mockResolvedValue(undefined);
  await start('reconnects', handle);
  const { exitCode } = await broker.exec(['rabbitmqctl', 'close_all_connections', 'test']);
  expect(exitCode).toBe(0);
  connection = await connect(process.env.RABBITMQ_URL!);
  channel = await connection.createChannel();
  publish();
  await vi.waitFor(() => expect(handle).toHaveBeenCalledTimes(1), WAIT);
});

test('receives messages again after its queue was deleted', async () => {
  await start('deleted', async () => {});
  await channel.deleteQueue('deleted');
  await vi.waitFor(() => expect(consumerCount()).resolves.toBe(1), WAIT);
});

test('a malformed URL is refused without showing the password', () => {
  vi.stubEnv('RABBITMQ_URL', 'amqp://kshop:s3cr/et@localhost:5672');
  expect(() => new Consumer('x', [], async () => {})).toThrow(/^invalid RABBITMQ_URL: special/);
  vi.unstubAllEnvs();
});

test('reads every example shared with the Go services', () => {
  const directory = '../../contracts/events/';
  const files = readdirSync(directory).filter((file) => file.endsWith('.json'));
  expect(files).not.toEqual([]);
  for (const file of files) {
    expect(`${decode(readFileSync(directory + file)).type}.json`).toBe(file);
  }
});
