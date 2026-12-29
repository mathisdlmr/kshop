import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Metadata, status } from '@grpc/grpc-js';
import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  type Product,
  SaleMode,
} from '@kshop/contracts/catalog';
import {
  CreateOrderRequest,
  OrderServiceClient,
  OrderStatus,
  PaymentMethod,
} from '@kshop/contracts/order';
import { grpcOptions, register, UnreadableError } from '@kshop/nest-kit';
import { INestMicroservice } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ClientGrpcProxy } from '@nestjs/microservices';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { first, firstValueFrom, map, of, Subject } from 'rxjs';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { PrismaClient } from './generated/prisma/client.js';
import { OrderConsumer } from './order.consumer.js';
import { measurePendingOrders, ordersCancelled } from './metrics.js';
import { OrderModule } from './order.module.js';

// The whole service, called over gRPC, with a real PostgreSQL. The catalog is replaced, and the
// messages are given to the consumer directly: RabbitMQ is tested in packages/nest-kit.
const URL = '127.0.0.1:50952';
const CARD = 'aaaaaaaa-0000-7000-8000-000000000001';
const OTHER_CARD = 'aaaaaaaa-0000-7000-8000-000000000002';
const AUCTIONED = 'aaaaaaaa-0000-7000-8000-000000000003';
const UNKNOWN = 'aaaaaaaa-0000-7000-8000-000000000009';
const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const TRACEPARENT = `00-${TRACE_ID}-b7ad6b7169203331-01`;
let postgres: StartedPostgreSqlContainer;
let app: INestMicroservice;
let client: ClientGrpcProxy;
let prisma: PrismaClient;

// Receives the traces, like Tempo. Only a finished span is sent.
let sentTraces = '';
const collector = createServer(async (request, response) => {
  for await (const chunk of request) sentTraces += chunk;
  response.end('{}');
});
const startCollector = async () => {
  await new Promise<void>((resolve) => collector.listen(0, '127.0.0.1', resolve));
  const { port } = collector.address() as AddressInfo;
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = `http://127.0.0.1:${port}`;
};
const SENT = { timeout: 8_000, interval: 100 }; // spans leave every 5 seconds

beforeAll(async () => {
  await startCollector();
  postgres = await new PostgreSqlContainer('postgres:18-alpine').start();
  process.env.ORDER_DATABASE_URL = postgres.getConnectionUri();
  process.env.CATALOG_GRPC_URL = '127.0.0.1:1'; // nobody answers there
  process.env.RABBITMQ_URL = 'amqp://127.0.0.1:1';
  process.env.RETRY_MIN_MS = process.env.RETRY_MAX_MS = '1';
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy']);
  app = await NestFactory.createMicroservice(OrderModule, {
    ...grpcOptions('order', URL),
    logger: false,
  });
  await app.listen();
  client = new ClientGrpcProxy(grpcOptions('order', URL).options);
  prisma = app.get(PrismaClient);
});

afterAll(async () => {
  client?.close();
  await app?.close();
  await postgres?.stop();
  collector.close();
});

const catalog = () => app.get<CatalogServiceClient>(CATALOG_SERVICE_NAME);
let products: Product[];

beforeEach(async () => {
  await prisma.$executeRaw`TRUNCATE orders, order_lines, outbox, processed_messages`;
  const product = {
    sku: '',
    description: '',
    category: 'First set',
    attributesJson: '',
    imageUrl: '/api/images/a.webp',
    saleMode: SaleMode.SALE_MODE_DIRECT,
  };
  products = [
    { ...product, id: CARD, name: 'Card', priceCents: 250 },
    { ...product, id: OTHER_CARD, name: 'Other card', priceCents: 100 },
    {
      ...product,
      id: AUCTIONED,
      name: 'Rare',
      priceCents: 1,
      saleMode: SaleMode.SALE_MODE_AUCTION,
    },
  ];
  vi.restoreAllMocks();
  vi.spyOn(catalog(), 'getProducts').mockImplementation(({ ids }) =>
    of({ products: products.filter(({ id }) => ids.includes(id)) }),
  );
});

const orders = () => client.getService<OrderServiceClient>('OrderService');

function as(user: string) {
  const metadata = new Metadata();
  metadata.set('x-user-id', user);
  metadata.set('x-user-email', `${user}@example.com`);
  return metadata;
}

async function create(fields: Partial<CreateOrderRequest> = {}, user = 'ash') {
  const request: CreateOrderRequest = {
    idempotencyKey: 'key-1',
    lines: [{ productId: CARD, quantity: 1 }],
    paymentMethod: PaymentMethod.PAYMENT_METHOD_TEST_SUCCESS,
    ...fields,
  };
  return (await firstValueFrom(orders().createOrder(request, as(user)))).order!;
}

const get = async (id: string, user = 'ash') =>
  (await firstValueFrom(orders().getOrder({ id }, as(user)))).order!;
const list = (page = 1, pageSize = 10, user = 'ash') =>
  firstValueFrom(orders().listOrders({ page, pageSize }, as(user)));

test('creates a PENDING order with the prices of the catalog', async () => {
  const lines = [
    { productId: CARD, quantity: 2 },
    { productId: OTHER_CARD, quantity: 3 },
  ];
  const order = await create({ lines, paymentMethod: PaymentMethod.PAYMENT_METHOD_TEST_SLOW });
  expect(order).toMatchObject({
    status: OrderStatus.ORDER_STATUS_PENDING,
    cancelReason: '',
    paymentMethod: PaymentMethod.PAYMENT_METHOD_TEST_SLOW,
    totalCents: 800,
    lines: [
      { productId: CARD, name: 'Card', unitPriceCents: 250, quantity: 2 },
      { productId: OTHER_CARD, name: 'Other card', unitPriceCents: 100, quantity: 3 },
    ],
  });
  expect(Math.abs(order.createdAt!.seconds - Date.now() / 1000)).toBeLessThan(60);

  // A new price does not change an order already made.
  products[0].priceCents = 999;
  expect(await get(order.id)).toEqual(order);
});

const forRabbitMQ = () =>
  prisma.outbox.findMany({ where: { topic: null }, orderBy: { seq: 'asc' } });
const forKafka = () =>
  prisma.outbox.findMany({ where: { topic: { not: null } }, orderBy: { seq: 'asc' } });

const readExample = (type: string) =>
  JSON.parse(readFileSync(`../../contracts/events/${type}.json`, 'utf8'));

test('writes inventory.reserve like the example shared with inventory', async () => {
  const example = readExample('inventory.reserve');
  const lines: { product_id: string; quantity: number }[] = example.data.lines;
  products = lines.map((line) => ({ ...products[0], id: line.product_id }));
  const order = await create({
    lines: lines.map((line) => ({ productId: line.product_id, quantity: line.quantity })),
  });
  const [message, ...others] = await forRabbitMQ();
  expect(others).toEqual([]);
  expect(message).toMatchObject({ routingKey: 'inventory.reserve', sentAt: null });
  expect(message.payload).toEqual({
    ...example,
    id: message.id,
    occurred_at: expect.any(String),
    data: { ...example.data, order_id: order.id },
  });
});

test('the message continues the trace of the call', async () => {
  const metadata = as('ash');
  metadata.set('traceparent', TRACEPARENT);
  const lines = [{ productId: CARD, quantity: 1 }];
  const request = { idempotencyKey: 'key-1', lines, paymentMethod: 1 };
  const { order } = await firstValueFrom(orders().createOrder(request, metadata));
  const [{ traceparent }] = await forRabbitMQ();
  expect(traceparent).toContain(TRACE_ID);
  expect(traceparent).not.toBe(TRACEPARENT); // the parent is now the span of order

  await vi.waitFor(() => expect(sentTraces).toContain(TRACE_ID), SENT);
  expect(sentTraces).toContain(`{"key":"order.id","value":{"stringValue":"${order!.id}"}}`);
}, 10_000);

test('the same key returns the same order, even with another content', async () => {
  const first = await create();
  const lines = [{ productId: OTHER_CARD, quantity: 5 }];
  expect(await create({ lines })).toEqual(first);
  expect(await forRabbitMQ()).toHaveLength(1);
  // The key belongs to a user.
  expect((await create({}, 'misty')).id).not.toBe(first.id);
});

test('two calls at the same time with the same key create one order', async () => {
  // The catalog answers once both calls are there: neither has seen the order of the other.
  let waiting = 0;
  const bothArrived = new Subject<void>();
  vi.spyOn(catalog(), 'getProducts').mockImplementation(() => {
    if (++waiting === 2) setTimeout(() => bothArrived.next());
    return bothArrived.pipe(
      first(),
      map(() => ({ products })),
    );
  });
  const [one, two] = await Promise.all([create(), create()]);
  expect(one).toEqual(two);
  expect(await prisma.order.count()).toBe(1);
  expect(await forRabbitMQ()).toHaveLength(1);
});

test('keeps no order if its message cannot be written', async () => {
  await prisma.$executeRaw`ALTER TABLE outbox ADD CONSTRAINT broken CHECK (false) NOT VALID`;
  try {
    await expect(create()).rejects.toMatchObject({ code: status.UNKNOWN });
  } finally {
    await prisma.$executeRaw`ALTER TABLE outbox DROP CONSTRAINT broken`;
  }
  expect(await prisma.order.count()).toBe(0);
});

test('a user only sees their own orders, most recent first', async () => {
  const first = await create({ idempotencyKey: 'a' });
  const second = await create({ idempotencyKey: 'b' });
  await create({}, 'misty');
  expect(await list()).toEqual({ orders: [second, first], total: 2 });
  expect(await list(2, 1)).toEqual({ orders: [first], total: 2 });
  await expect(get(first.id, 'misty')).rejects.toMatchObject({ code: status.NOT_FOUND });
});

test('a call without a user is UNAUTHENTICATED', async () => {
  const call = firstValueFrom(orders().listOrders({ page: 1, pageSize: 1 }));
  await expect(call).rejects.toMatchObject({ code: status.UNAUTHENTICATED });
});

test('an order is refused when the catalog does not answer', async () => {
  vi.restoreAllMocks();
  await expect(create()).rejects.toMatchObject({ code: status.UNAVAILABLE });
});

// Gives the order an answer of inventory or payment, in the form of the shared example.
function answer(orderId: string, type: string, id = randomUUID()) {
  const { data } = readExample(type);
  return app.get(OrderConsumer).handle({ id, type, data: { ...data, order_id: orderId } });
}

// The messages sent for the order since its creation, in the order of the outbox.
async function sentAfterReserve() {
  return (await forRabbitMQ())
    .slice(1)
    .map((message) => message.payload as { type: string; data: object });
}

const { ORDER_STATUS_RESERVED, ORDER_STATUS_CONFIRMED, ORDER_STATUS_CANCELLED } = OrderStatus;

test('stock reserved then payment accepted: CONFIRMED', async () => {
  const { id } = await create({ lines: [{ productId: CARD, quantity: 3 }] });
  await answer(id, 'inventory.reserved');
  expect((await get(id)).status).toBe(ORDER_STATUS_RESERVED);
  await answer(id, 'payment.succeeded');
  expect(await get(id)).toMatchObject({ status: ORDER_STATUS_CONFIRMED, cancelReason: '' });

  const [charge, confirm, email, ...others] = await sentAfterReserve();
  expect(charge).toMatchObject({
    type: 'payment.charge',
    data: { ...readExample('payment.charge').data, order_id: id, amount_cents: 750 },
  });
  expect(confirm).toMatchObject({ type: 'inventory.confirm', data: { order_id: id } });
  // Same shape as the example shared with notification, with the values of this order.
  const params = {
    order_id: id,
    total_cents: 750,
    lines: [{ name: 'Card', quantity: 3, unit_price_cents: 250 }],
  };
  const example = readExample('notification.send').data;
  expect(Object.keys(params)).toEqual(Object.keys(example.params));
  expect(email).toMatchObject({ type: 'notification.send' });
  expect(email.data).toEqual({ ...example, to: 'ash@example.com', params });
  expect(others).toEqual([]);
});

test('an auction won becomes an order at its price, once, even if it comes twice', async () => {
  const message = readExample('order.create');
  const { auction_id, user_id, user_email, product_id, name, image_url, price_cents } =
    message.data;
  const consumer = app.get(OrderConsumer);
  await Promise.all([1, 2, 3].map(() => consumer.handle(message)));

  const { orders: all } = await list(1, 10, user_id);
  expect(all).toHaveLength(1);
  const [{ id }] = all;
  expect(all[0]).toMatchObject({
    status: OrderStatus.ORDER_STATUS_PENDING,
    totalCents: price_cents,
    lines: [
      {
        productId: product_id,
        name,
        imageUrl: image_url,
        unitPriceCents: price_cents,
        quantity: 1,
      },
    ],
  });
  expect(catalog().getProducts).not.toHaveBeenCalled();
  const [reserve, ...others] = await forRabbitMQ();
  expect(others).toEqual([]);
  expect(reserve.payload).toMatchObject({
    type: 'inventory.reserve',
    data: { order_id: id, lines: [{ product_id, quantity: 1 }] },
  });
  expect(await prisma.order.findUnique({ where: { id } })).toMatchObject({
    idempotencyKey: `auction:${auction_id}`,
    userEmail: user_email,
  });

  await answer(id, 'inventory.reserved');
  await answer(id, 'payment.succeeded');
  expect((await get(id, user_id)).status).toBe(ORDER_STATUS_CONFIRMED);
});

test.each(Object.keys(readExample('order.create').data))(
  'an auction won without %s goes to the DLQ, and its values stay out of the logs',
  async (field) => {
    const { data, ...message } = readExample('order.create');
    const call = app.get(OrderConsumer).handle({ ...message, data: { ...data, [field]: null } });
    const error = await call.catch((reason) => reason);
    expect(error).toBeInstanceOf(UnreadableError);
    expect(error.message).toBe(`missing or malformed: ${field}`);
    expect(await prisma.order.count()).toBe(0);
  },
);

test('nobody can take the key of an auction before its end', async () => {
  const idempotencyKey = `auction:${readExample('order.create').data.auction_id}`;
  await expect(create({ idempotencyKey })).rejects.toMatchObject({
    code: status.INVALID_ARGUMENT,
  });
});

test('payment declined: CANCELLED, and the stock is released', async () => {
  const { id } = await create();
  await answer(id, 'inventory.reserved');
  await answer(id, 'payment.failed');
  const expected = { status: ORDER_STATUS_CANCELLED, cancelReason: 'payment_declined' };
  expect(await get(id)).toMatchObject(expected);
  const [, release, ...others] = await sentAfterReserve();
  expect(release).toMatchObject({ type: 'inventory.release', data: { order_id: id } });
  expect(others).toEqual([]);
});

test('not enough stock: CANCELLED, and nothing is sent', async () => {
  const { id } = await create();
  await answer(id, 'inventory.rejected');
  const expected = { status: ORDER_STATUS_CANCELLED, cancelReason: 'out_of_stock' };
  expect(await get(id)).toMatchObject(expected);
  expect(await sentAfterReserve()).toEqual([]);
});

test.each([
  ['order.confirmed', ['inventory.reserved', 'payment.succeeded']],
  ['order.cancelled', ['inventory.reserved', 'payment.failed']],
])('announces order.created then %s, like the shared examples', async (last, answers) => {
  const { lines, user_id } = readExample('order.created').data;
  products = lines.map((line: Record<string, string>) => ({
    ...products[0],
    id: line.product_id,
    name: line.name,
    imageUrl: line.image_url,
    category: line.category,
    priceCents: line.unit_price_cents,
  }));
  const wanted = lines.map((line: { product_id: string; quantity: number }) => {
    return { productId: line.product_id, quantity: line.quantity };
  });
  const { id } = await create({ lines: wanted }, user_id);
  for (const type of answers) await answer(id, type);

  const messages = await forKafka();
  expect(messages.map((message) => message.payload)).toEqual(
    ['order.created', last].map((type) => ({
      ...readExample(type),
      id: expect.any(String),
      occurred_at: expect.any(String),
      data: { ...readExample(type).data, order_id: id },
    })),
  );
  for (const { topic, key } of messages) expect([topic, key]).toEqual(['orders.events', id]);
});

test('an order without stock is announced as cancelled too', async () => {
  const { id } = await create();
  await answer(id, 'inventory.rejected');
  const [, { payload }] = await forKafka();
  expect(payload).toMatchObject({
    type: 'order.cancelled',
    data: { order_id: id, user_id: 'ash', reason: 'out_of_stock' },
  });
});

test('the same message twice at the same time is handled once', async () => {
  const { id } = await create();
  const messageId = randomUUID();
  await Promise.all([1, 2, 3].map(() => answer(id, 'inventory.reserved', messageId)));
  expect(await sentAfterReserve()).toHaveLength(1);
  // Even in the expected status, a message already handled does nothing.
  await prisma.order.update({ where: { id }, data: { status: 'PENDING' } });
  await answer(id, 'inventory.reserved', messageId);
  expect(await sentAfterReserve()).toHaveLength(1);
});

test.each([
  ['PENDING', 'payment.succeeded'],
  ['PENDING', 'payment.failed'],
  ['RESERVED', 'inventory.reserved'],
  ['RESERVED', 'inventory.rejected'],
  ['CONFIRMED', 'payment.failed'],
  ['CANCELLED', 'inventory.reserved'],
  ['CANCELLED', 'payment.succeeded'],
])('an order %s ignores %s', async (current, type) => {
  const { id } = await create();
  await prisma.order.update({ where: { id }, data: { status: current } });
  await answer(id, type);
  expect((await prisma.order.findUnique({ where: { id } }))?.status).toBe(current);
  expect(await sentAfterReserve()).toEqual([]);
});

test('an answer for an unknown order is ignored', async () => {
  await answer(UNKNOWN, 'inventory.reserved');
  expect(await prisma.outbox.count()).toBe(0);
});

const cancelled = async (reason: string) =>
  (await ordersCancelled.get()).values.find(({ labels }) => labels.reason === reason)!.value;

test('a cancelled order counts once, even if its message fails first or comes twice', async () => {
  const before = await cancelled('payment_declined');
  const { id } = await create();
  await answer(id, 'inventory.reserved');
  const messageId = randomUUID();
  await prisma.$executeRaw`ALTER TABLE outbox RENAME TO outbox_away`;
  await expect(answer(id, 'payment.failed', messageId)).rejects.toThrow();
  await prisma.$executeRaw`ALTER TABLE outbox_away RENAME TO outbox`;
  expect(await cancelled('payment_declined')).toBe(before);
  await answer(id, 'payment.failed', messageId);
  await answer(id, 'payment.failed', messageId);
  expect(await cancelled('payment_declined')).toBe(before + 1);
});

test('the metrics give the number and the age of the orders still waiting', async () => {
  measurePendingOrders(prisma);
  const measure = () => register.metrics();
  expect(await measure()).toContain('kshop_orders_pending 0\n');
  expect(await measure()).toContain('kshop_orders_oldest_pending_seconds 0\n');

  const { id } = await create();
  const other = await create({ idempotencyKey: 'key-2' });
  await answer(other.id, 'inventory.rejected');
  await prisma.order.update({ where: { id }, data: { createdAt: new Date(Date.now() - 660_000) } });
  expect(await measure()).toContain('kshop_orders_pending 1\n');
  expect(await measure()).toMatch(/kshop_orders_oldest_pending_seconds 66\d/);
});

test('a message that failed can be handled again', async () => {
  const { id } = await create();
  const messageId = randomUUID();
  await prisma.$executeRaw`ALTER TABLE outbox ADD CONSTRAINT broken CHECK (false) NOT VALID`;
  try {
    await expect(answer(id, 'inventory.reserved', messageId)).rejects.toThrow();
  } finally {
    await prisma.$executeRaw`ALTER TABLE outbox DROP CONSTRAINT broken`;
  }
  expect((await get(id)).status).toBe(OrderStatus.ORDER_STATUS_PENDING);
  await answer(id, 'inventory.reserved', messageId);
  expect((await get(id)).status).toBe(ORDER_STATUS_RESERVED);
});

test.each([
  ['an unknown type', 'payment.other', { order_id: UNKNOWN }],
  ['no order_id', 'payment.failed', {}],
])('a message with %s is unreadable', async (_name, type, data) => {
  const handled = app.get(OrderConsumer).handle({ id: randomUUID(), type, data });
  await expect(handled).rejects.toThrow(UnreadableError);
});

const line = (productId: string, quantity = 1) => ({ lines: [{ productId, quantity }] });
const uuid = (n: number) => `aaaaaaaa-0000-7000-8000-${String(n).padStart(12, '0')}`;
const manyLines = Array.from({ length: 101 }, (_, n) => line(uuid(n)).lines[0]);

test.each<[string, status, () => Promise<unknown>]>([
  ['an unknown product', status.NOT_FOUND, () => create(line(UNKNOWN))],
  ['a product at auction', status.FAILED_PRECONDITION, () => create(line(AUCTIONED))],
  ['no key', status.INVALID_ARGUMENT, () => create({ idempotencyKey: '' })],
  ['a strange key', status.INVALID_ARGUMENT, () => create({ idempotencyKey: 'a b' })],
  ['no line', status.INVALID_ARGUMENT, () => create({ lines: [] })],
  ['101 lines', status.INVALID_ARGUMENT, () => create({ lines: manyLines })],
  ['a malformed product id', status.INVALID_ARGUMENT, () => create(line('x'))],
  ['a quantity of 0', status.INVALID_ARGUMENT, () => create(line(CARD, 0))],
  ['a quantity of 100', status.INVALID_ARGUMENT, () => create(line(CARD, 100))],
  [
    'a product on two lines',
    status.INVALID_ARGUMENT,
    () => create({ lines: [...line(CARD).lines, ...line(CARD).lines] }),
  ],
  [
    'no payment method',
    status.INVALID_ARGUMENT,
    () => create({ paymentMethod: PaymentMethod.PAYMENT_METHOD_UNSPECIFIED }),
  ],
  ['an unknown order', status.NOT_FOUND, () => get(UNKNOWN)],
  ['a malformed order id', status.INVALID_ARGUMENT, () => get('x')],
  ['page 0', status.INVALID_ARGUMENT, () => list(0)],
  ['a page of 101 orders', status.INVALID_ARGUMENT, () => list(1, 101)],
])('%s is refused', async (_name, code, call) => {
  await expect(call()).rejects.toMatchObject({ code });
  expect(await prisma.order.count()).toBe(0);
});
