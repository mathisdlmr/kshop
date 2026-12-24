import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Metadata, status } from '@grpc/grpc-js';
import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  type Product,
  SaleMode,
} from '@kshop/contracts/catalog';
import {
  CreateOrderRequest,
  CreateOrderResponse,
  GetOrderResponse,
  ListOrdersResponse,
  OrderStatus,
  PaymentMethod,
} from '@kshop/contracts/order';
import { grpcOptions } from '@kshop/nest-kit';
import { INestMicroservice } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ClientGrpcProxy } from '@nestjs/microservices';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { first, firstValueFrom, map, type Observable, of, Subject } from 'rxjs';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { PrismaClient } from './generated/prisma/client.js';
import { OrderModule } from './order.module.js';

// The whole service, called over gRPC, with a real PostgreSQL. Only the catalog is replaced.
const URL = '127.0.0.1:50952';
const CARD = 'aaaaaaaa-0000-7000-8000-000000000001';
const OTHER_CARD = 'aaaaaaaa-0000-7000-8000-000000000002';
const AUCTIONED = 'aaaaaaaa-0000-7000-8000-000000000003';
const UNKNOWN = 'aaaaaaaa-0000-7000-8000-000000000009';
let postgres: StartedPostgreSqlContainer;
let app: INestMicroservice;
let client: ClientGrpcProxy;
let prisma: PrismaClient;

beforeAll(async () => {
  postgres = await new PostgreSqlContainer('postgres:18-alpine').start();
  process.env.ORDER_DATABASE_URL = postgres.getConnectionUri();
  process.env.CATALOG_GRPC_URL = '127.0.0.1:1'; // nobody answers there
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
});

const catalog = () => app.get<CatalogServiceClient>(CATALOG_SERVICE_NAME);
let products: Product[];

beforeEach(async () => {
  await prisma.$executeRaw`TRUNCATE orders, order_lines, outbox`;
  const product = {
    sku: '',
    description: '',
    category: '',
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

// The generated client has no parameter for the metadata.
type Call<Response> = (request: object, metadata?: Metadata) => Observable<Response>;
interface Orders {
  createOrder: Call<CreateOrderResponse>;
  getOrder: Call<GetOrderResponse>;
  listOrders: Call<ListOrdersResponse>;
}
const orders = () => client.getService<Orders>('OrderService');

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

test('writes inventory.reserve like the example shared with inventory', async () => {
  const file = '../../contracts/events/inventory.reserve.json';
  const example = JSON.parse(readFileSync(file, 'utf8'));
  const lines: { product_id: string; quantity: number }[] = example.data.lines;
  products = lines.map((line) => ({ ...products[0], id: line.product_id }));
  const order = await create({
    lines: lines.map((line) => ({ productId: line.product_id, quantity: line.quantity })),
  });
  const [message, ...others] = await prisma.outbox.findMany();
  expect(others).toEqual([]);
  expect(message).toMatchObject({ routingKey: 'inventory.reserve', sentAt: null });
  expect(message.payload).toEqual({
    ...example,
    id: message.id,
    occurred_at: expect.any(String),
    data: { ...example.data, order_id: order.id },
  });
});

test('the same key returns the same order, even with another content', async () => {
  const first = await create();
  const lines = [{ productId: OTHER_CARD, quantity: 5 }];
  expect(await create({ lines })).toEqual(first);
  expect(await prisma.outbox.count()).toBe(1);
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
  expect(await prisma.outbox.count()).toBe(1);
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
