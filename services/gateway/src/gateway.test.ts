import 'reflect-metadata';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Metadata, status } from '@grpc/grpc-js';
import { AnalyticsServiceControllerMethods } from '@kshop/contracts/analytics';
import { AuctionServiceControllerMethods, AuctionStatus } from '@kshop/contracts/auction';
import { CartServiceControllerMethods } from '@kshop/contracts/cart';
import { CatalogServiceControllerMethods, SaleMode } from '@kshop/contracts/catalog';
import { CollectionServiceControllerMethods } from '@kshop/contracts/collection';
import { InventoryServiceControllerMethods } from '@kshop/contracts/inventory';
import {
  type CreateOrderRequest,
  OrderServiceControllerMethods,
  OrderStatus,
  PaymentMethod,
} from '@kshop/contracts/order';
import { PaymentServiceControllerMethods, PaymentStatus } from '@kshop/contracts/payment';
import { SearchServiceControllerMethods, Sort } from '@kshop/contracts/search';
import { grpcOptions } from '@kshop/nest-kit';
import { Controller, INestApplication, INestMicroservice, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { RpcException } from '@nestjs/microservices';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { GatewayModule } from './gateway.module.js';
import { ADMIN, CUSTOMER, startKeycloak } from './test/fake-keycloak.js';

const CATALOG_URL = '127.0.0.1:50940';
const PRODUCT = {
  id: 'known',
  sku: 'a-1',
  name: 'Card',
  description: '',
  priceCents: 250,
  imageUrl: '/api/images/a-1.webp',
  category: 'first',
};

const saleModes: object[] = []; // what each call to setSaleMode contained

// A real gRPC server with fixed answers. The id chooses the answer.
@Controller()
@CatalogServiceControllerMethods()
class FakeCatalog {
  async getProduct({ id }: { id: string }) {
    if (id === 'slow') await sleep(4_000);
    if (id === 'crash') throw new Error('secret detail');
    // An id such as NOT_FOUND asks for that error.
    const code = status[id as keyof typeof status];
    if (code) throw new RpcException({ code, message: `the reason of ${id}` });
    return {
      product: { ...PRODUCT, saleMode: SaleMode.SALE_MODE_AUCTION, attributesJson: '{"hp":60}' },
    };
  }
  getProducts({ ids }: { ids: string[] }) {
    const known = ids.filter((id) => id !== 'unknown');
    // Hidden, except those whose id says it. Not in the order of the request.
    const products = known.map((id) => ({
      ...PRODUCT,
      id,
      saleMode: id.startsWith('sold') ? SaleMode.SALE_MODE_DIRECT : SaleMode.SALE_MODE_HIDDEN,
      attributesJson: '{}',
    }));
    return { products: products.sort((a, b) => a.id.localeCompare(b.id)) };
  }
  upsertProduct() {}
  setCategoryLogo() {}
  setSaleMode(request: object) {
    saleModes.push(request);
    return {};
  }
  // Sends the request back, to check what the gateway asked for.
  listProducts(request: object) {
    const attributesJson = JSON.stringify(request);
    return {
      products: [{ ...PRODUCT, saleMode: SaleMode.SALE_MODE_DIRECT, attributesJson }],
      total: 1,
      categories: [{ name: 'first', productCount: 1, imageUrl: '/a.webp', logoUrl: '/logo.webp' }],
    };
  }
}

@Module({ controllers: [FakeCatalog] })
class FakeCatalogModule {}

let stockIsDown = false;

@Controller()
@InventoryServiceControllerMethods()
class FakeInventory {
  getStock({ productIds }: { productIds: string[] }) {
    if (stockIsDown) throw new RpcException({ code: status.UNAVAILABLE, message: '' });
    const known = productIds.filter((id) => id === 'known');
    return { stocks: known.map((productId) => ({ productId, available: 3, reserved: 1 })) };
  }
  setStock(request: { productId: string; available: number }) {
    return { stock: { ...request, reserved: 1 } };
  }
}

const CREATED_AT = { seconds: 1_766_570_400, nanos: 250_000_000 };
const ORDER = {
  id: 'paid',
  status: OrderStatus.ORDER_STATUS_CANCELLED,
  cancelReason: 'payment_declined',
  paymentMethod: PaymentMethod.PAYMENT_METHOD_TEST_DECLINED,
  totalCents: 500,
  createdAt: CREATED_AT,
  lines: [
    { productId: 'known', name: 'Card', imageUrl: '/a.webp', unitPriceCents: 250, quantity: 2 },
  ],
};
const ORDER_JSON = {
  ...ORDER,
  status: 'CANCELLED',
  paymentMethod: 'test_declined',
  createdAt: '2025-12-24T10:00:00.250Z',
};
// What the last call to order, collection or auction contained.
let received: { request: object; user: unknown[] };
let added: typeof received; // same, for setAddedQuantity
const traceIds: Record<string, string> = {}; // by order id

@Controller()
@OrderServiceControllerMethods()
class FakeOrder {
  createOrder(request: CreateOrderRequest, metadata?: Metadata) {
    keep(request, metadata);
    return { order: ORDER };
  }
  getOrder({ id }: { id: string }, metadata?: Metadata) {
    keep({ id }, metadata);
    traceIds[id] = String(metadata!.get('traceparent')[0]).split('-')[1];
    if (id === 'other') throw new RpcException({ code: status.NOT_FOUND, message: 'no order' });
    return { order: { ...ORDER, id } };
  }
  listOrders(request: object, metadata?: Metadata) {
    keep(request, metadata);
    return { orders: [ORDER], total: 1 };
  }
}

function keep(request: object, metadata?: Metadata) {
  received = { request, user: ['x-user-id', 'x-user-email'].flatMap((k) => metadata!.get(k)) };
}

@Controller()
@PaymentServiceControllerMethods()
class FakePayment {
  getPayment({ orderId }: { orderId: string }) {
    if (orderId === 'unpaid') throw new RpcException({ code: status.NOT_FOUND, message: '' });
    if (orderId === 'broken') throw new Error('database is down');
    const failed = { status: PaymentStatus.PAYMENT_STATUS_FAILED, reason: 'card_declined' };
    return { payment: { id: 'p', orderId, amountCents: 500, createdAt: CREATED_AT, ...failed } };
  }
}

// What each call to cart contained.
let cartCalls: unknown[] = [];
let cartIsDown = false;

@Controller()
@CartServiceControllerMethods()
class FakeCart {
  getCart(_request: object, metadata?: Metadata) {
    return this.answer('get', metadata);
  }
  setItem(request: object, metadata?: Metadata) {
    return this.answer(request, metadata);
  }
  clearCart(_request: object, metadata?: Metadata) {
    this.answer('clear', metadata);
    return {};
  }
  private answer(call: unknown, metadata?: Metadata) {
    cartCalls.push([call, metadata!.get('x-user-id')[0]]);
    if (cartIsDown) throw new RpcException({ code: status.UNAVAILABLE, message: '' });
    return { items: [{ productId: 'known', quantity: 2 }] };
  }
}

@Controller()
@SearchServiceControllerMethods()
class FakeSearch {
  // Sends the request back, like listProducts.
  searchProducts(request: { text: string }) {
    if (request.text === 'refused') {
      throw new RpcException({ code: status.INVALID_ARGUMENT, message: 'the reason' });
    }
    const attributesJson = JSON.stringify(request);
    return {
      products: [{ ...PRODUCT, saleMode: SaleMode.SALE_MODE_DIRECT, attributesJson }],
      total: 1,
      facets: [{ key: 'rarity', values: [{ value: 'Rare', productCount: 1 }] }],
    };
  }
}

const OWNED = {
  products: [
    { productId: 'known', name: 'Card', imageUrl: '/a.webp', category: 'first', quantity: 2 },
  ],
  total: 1,
  categories: [{ name: 'first', ownedCount: 1 }],
};

@Controller()
@CollectionServiceControllerMethods()
class FakeCollection {
  getCollection(request: object, metadata?: Metadata) {
    keep(request, metadata);
    return OWNED;
  }
  getOwnedQuantity(request: object, metadata?: Metadata) {
    keep(request, metadata);
    return { bought: 1, added: 2 };
  }
  setAddedQuantity(request: object, metadata?: Metadata) {
    keep(request, metadata);
    added = received; // getOwnedQuantity comes next
    return {};
  }
}

const STATS = {
  createdOrders: 3,
  confirmedOrders: 1,
  cancelledOrders: 1,
  revenueCents: 2 ** 40, // more than an int32
  topProducts: [{ productId: 'known', name: 'Card', quantity: 2, revenueCents: 500 }],
};

@Controller()
@AnalyticsServiceControllerMethods()
class FakeAnalytics {
  getSalesStats() {
    return STATS;
  }
  getRecommendations({ productId }: { productId: string }) {
    if (productId === 'down') throw new RpcException({ code: status.UNAVAILABLE, message: '' });
    return { productIds: productId === 'alone' ? [] : ['sold-2', 'hidden', 'sold-1'] };
  }
}

const AUCTION = {
  id: 'open',
  productId: 'known',
  name: 'Card',
  imageUrl: '/a.webp',
  category: 'first',
  status: AuctionStatus.AUCTION_STATUS_OPEN,
  startCents: 100,
  bestCents: 250,
  isMine: true,
  endsAt: CREATED_AT,
};
const AUCTION_JSON = { ...AUCTION, status: 'OPEN', endsAt: '2025-12-24T10:00:00.250Z' };

@Controller()
@AuctionServiceControllerMethods()
class FakeAuction {
  createAuction(request: object, metadata?: Metadata) {
    keep(request, metadata);
    return { auction: AUCTION };
  }
  listAuctions(request: { productId: string }, metadata?: Metadata) {
    keep(request, metadata);
    if (request.productId === 'closed') {
      return { auctions: [{ ...AUCTION, status: AuctionStatus.AUCTION_STATUS_CLOSED }], total: 1 };
    }
    if (request.productId === 'never') return { auctions: [], total: 0 };
    return { auctions: [AUCTION], total: 1 };
  }
  getAuction(request: object, metadata?: Metadata) {
    keep(request, metadata);
    const bid = { amountCents: 250, isMine: true, createdAt: CREATED_AT };
    return { auction: { ...AUCTION, status: AuctionStatus.AUCTION_STATUS_CLOSED }, bids: [bid] };
  }
  placeBid(request: { amountCents: number }, metadata?: Metadata) {
    keep(request, metadata);
    if (request.amountCents < 251) {
      throw new RpcException({ code: status.FAILED_PRECONDITION, message: 'too low' });
    }
    return { auction: AUCTION };
  }
}

@Module({ controllers: [FakeAuction] })
class FakeAuctionModule {}
@Module({ controllers: [FakeAnalytics] })
class FakeAnalyticsModule {}
@Module({ controllers: [FakeCollection] })
class FakeCollectionModule {}
@Module({ controllers: [FakeSearch] })
class FakeSearchModule {}
@Module({ controllers: [FakeCart] })
class FakeCartModule {}
@Module({ controllers: [FakeInventory] })
class FakeInventoryModule {}
@Module({ controllers: [FakeOrder] })
class FakeOrderModule {}
@Module({ controllers: [FakePayment] })
class FakePaymentModule {}

// Just enough S3 to read one image. The other keys are missing, broken or too slow.
const bucket = createServer((request, response) => {
  // Also answers to the keys that the gateway must refuse by itself.
  if (/a-1\.(webp|png)/.test(request.url ?? '')) return response.end('image');
  if (request.url?.startsWith('/images/broken.webp')) return response.writeHead(403).end();
  if (request.url?.startsWith('/images/frozen.webp')) {
    // The headers arrive, the content never does.
    return response.writeHead(200, { 'content-length': 5 }).write('i');
  }
  response.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
});

let catalog: INestMicroservice;
let others: INestMicroservice[];
let app: INestApplication;
let url: string;
let keycloak: Awaited<ReturnType<typeof startKeycloak>>;
// Sent with every request. Undefined: a visitor who is not logged in.
let user: object | undefined;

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
  keycloak = await startKeycloak();
  await new Promise<void>((resolve) => bucket.listen(50941, '127.0.0.1', resolve));
  Object.assign(process.env, {
    CATALOG_GRPC_URL: CATALOG_URL,
    INVENTORY_GRPC_URL: '127.0.0.1:50942',
    ORDER_GRPC_URL: '127.0.0.1:50943',
    PAYMENT_GRPC_URL: '127.0.0.1:50944',
    CART_GRPC_URL: '127.0.0.1:50945',
    SEARCH_GRPC_URL: '127.0.0.1:50946',
    COLLECTION_GRPC_URL: '127.0.0.1:50947',
    ANALYTICS_GRPC_URL: '127.0.0.1:50948',
    AUCTION_GRPC_URL: '127.0.0.1:50949',
    S3_ENDPOINT: 'http://127.0.0.1:50941',
    S3_REGION: 'garage',
    S3_BUCKET: 'images',
    S3_ACCESS_KEY_ID: 'id',
    S3_SECRET_ACCESS_KEY: 'secret',
  });
  catalog = await serve(FakeCatalogModule, 'catalog');
  others = [
    await serve(FakeInventoryModule, 'inventory'),
    await serve(FakeOrderModule, 'order'),
    await serve(FakePaymentModule, 'payment'),
    await serve(FakeCartModule, 'cart'),
    await serve(FakeSearchModule, 'search'),
    await serve(FakeCollectionModule, 'collection'),
    await serve(FakeAnalyticsModule, 'analytics'),
    await serve(FakeAuctionModule, 'auction'),
  ];
  app = await NestFactory.create(GatewayModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl();
});

async function serve(module: object, service: string) {
  const address = process.env[`${service.toUpperCase()}_GRPC_URL`]!;
  const options = { ...grpcOptions(service, address), logger: false as const };
  const server = await NestFactory.createMicroservice(module, options);
  await server.listen();
  return server;
}

beforeEach(() => {
  stockIsDown = false;
  cartIsDown = false;
  cartCalls = [];
  user = CUSTOMER;
});

afterAll(async () => {
  await app?.close();
  for (const server of others ?? []) await server.close();
  await catalog?.close();
  keycloak?.close();
  collector.close();
  bucket.closeAllConnections();
  bucket.close();
});

async function call(path: string, init: RequestInit = {}) {
  const cookie = user ? `access_token=${await keycloak.token(user)}` : '';
  const response = await fetch(url + path, { ...init, headers: { ...init.headers, cookie } });
  return { status: response.status, body: await response.json() };
}
const get = (path: string) => call(path);

function send(method: string, path: string, body: unknown, headers = {}) {
  const init = { 'content-type': 'application/json', ...headers };
  return call(path, { method, headers: init, body: JSON.stringify(body) });
}

test('returns a product', async () => {
  expect(await get('/api/products/known')).toEqual({
    status: 200,
    body: { ...PRODUCT, saleMode: 'auction', attributes: { hp: 60 }, available: 3 },
  });
});

test.each([
  ['', { category: '', page: 1, pageSize: 24 }],
  ['?category=first&page=2&pageSize=10', { category: 'first', page: 2, pageSize: 10 }],
])('lists products with "%s"', async (query, request) => {
  expect(await get(`/api/products${query}`)).toEqual({
    status: 200,
    body: {
      products: [{ ...PRODUCT, saleMode: 'direct', attributes: request, available: 3 }],
      total: 1,
      categories: [{ name: 'first', productCount: 1, imageUrl: '/a.webp', logoUrl: '/logo.webp' }],
    },
  });
});

const NO_SEARCH = {
  text: '',
  category: '',
  filters: [],
  sort: Sort.SORT_UNSPECIFIED,
  page: 1,
  pageSize: 24,
  facetKeys: [],
};
test.each([
  ['', NO_SEARCH],
  [
    '?q=fire&category=first&sort=price_asc&page=2&pageSize=10&facets=rarity,types',
    {
      ...NO_SEARCH,
      text: 'fire',
      category: 'first',
      sort: Sort.SORT_PRICE_ASC,
      page: 2,
      pageSize: 10,
      facetKeys: ['rarity', 'types'],
    },
  ],
  ['?facets=', NO_SEARCH],
  ['?facets=a&facets=b', { ...NO_SEARCH, facetKeys: ['a', 'b'] }],
  ['?filter=rarity:Rare', { ...NO_SEARCH, filters: [{ key: 'rarity', values: ['Rare'] }] }],
  [
    '?filter=rarity:Rare&filter=types:a:b&filter=rarity:Common',
    {
      ...NO_SEARCH,
      filters: [
        { key: 'rarity', values: ['Rare', 'Common'] },
        { key: 'types', values: ['a:b'] },
      ],
    },
  ],
])('searches with "%s"', async (query, request) => {
  expect(await get(`/api/search${query}`)).toEqual({
    status: 200,
    body: {
      products: [{ ...PRODUCT, saleMode: 'direct', attributes: request, available: 3 }],
      total: 1,
      facets: [{ key: 'rarity', values: [{ value: 'Rare', productCount: 1 }] }],
    },
  });
});

test('refuses an unknown sort, or what search refuses', async () => {
  expect((await get('/api/search?sort=best')).status).toBe(400);
  expect((await get('/api/search?sort=toString')).status).toBe(400);
  expect((await get('/api/search?q=refused')).status).toBe(400);
});

test('returns the products of a list of ids, even hidden, without the unknown ones', async () => {
  const { status, body } = await get('/api/products/by-ids?ids=known,other,unknown');
  expect(status).toBe(200);
  expect(body.products).toMatchObject([
    { id: 'known', saleMode: 'hidden', attributes: {}, available: 3 },
    { id: 'other', saleMode: 'hidden', attributes: {}, available: null },
  ]);
});

test('without inventory, products are shown without their stock', async () => {
  stockIsDown = true;
  expect(await get('/api/products/known')).toMatchObject({
    status: 200,
    body: { available: null },
  });
});

test('recommends the products bought together, best first, without the hidden ones', async () => {
  const { status, body } = await get('/api/products/known/recommendations');
  expect(status).toBe(200);
  expect(body.products.map(({ id }: { id: string }) => id)).toEqual(['sold-2', 'sold-1']);
  expect(body.products[0]).toMatchObject({ saleMode: 'direct', available: null });
  expect(await get('/api/products/alone/recommendations')).toEqual({
    status: 200,
    body: { products: [] },
  });
  expect((await get('/api/products/down/recommendations')).status).toBe(503);
});

test('only an admin sees the sales', async () => {
  expect((await get('/api/admin/stats')).status).toBe(403);
  user = ADMIN;
  expect(await get('/api/admin/stats')).toEqual({ status: 200, body: STATS });
  user = undefined;
  expect((await get('/api/admin/stats')).status).toBe(401);
});

test('returns the collection of the user', async () => {
  const user = [CUSTOMER.sub, CUSTOMER.email];
  expect(await get('/api/collection')).toEqual({ status: 200, body: OWNED });
  expect(received).toEqual({ request: { category: '', page: 1, pageSize: 24 }, user });
  await get('/api/collection?category=first&page=2&pageSize=10');
  expect(received).toEqual({ request: { category: 'first', page: 2, pageSize: 10 }, user });
});

test('adds a product to the collection, with the name and the image of catalog', async () => {
  const user = [CUSTOMER.sub, CUSTOMER.email];
  const copies = { status: 200, body: { bought: 1, added: 2 } };
  expect(await get('/api/collection/known')).toEqual(copies);
  expect(received).toEqual({ request: { productId: 'known' }, user });
  const body = { quantity: 2, name: 'chosen by the browser' };
  expect(await send('PUT', '/api/collection/known', body)).toEqual(copies);
  const { name, imageUrl, category } = PRODUCT;
  const request = { productId: 'known', name, imageUrl, category, quantity: 2 };
  expect(added).toEqual({ request, user });
  expect((await send('PUT', '/api/collection/NOT_FOUND', { quantity: 1 })).status).toBe(404);
  expect((await send('PUT', '/api/collection/known', { quantity: '1' })).status).toBe(400);
});

test('buying, the cart, the orders and the collection need a login', async () => {
  user = undefined;
  const refused = { status: 401, body: { error: { code: 'UNAUTHENTICATED' } } };
  expect(await send('POST', '/api/checkout', {})).toMatchObject(refused);
  expect(await get('/api/cart')).toMatchObject(refused);
  expect(await get('/api/orders')).toMatchObject(refused);
  expect(await get('/api/collection')).toMatchObject(refused);
  expect(await send('PUT', '/api/collection/known', { quantity: 1 })).toMatchObject(refused);
  expect(await get('/api/orders/paid')).toMatchObject(refused);
  expect(await send('PUT', '/api/admin/stock/known', { available: 7 })).toMatchObject(refused);
  expect((await get('/api/products')).status).toBe(200);
});

test('only an admin sets the stock', async () => {
  expect(await send('PUT', '/api/admin/stock/known', { available: 7 })).toMatchObject({
    status: 403,
    body: { error: { code: 'PERMISSION_DENIED' } },
  });
  user = ADMIN;
  expect(await send('PUT', '/api/admin/stock/known', { available: 7 })).toEqual({
    status: 200,
    body: { productId: 'known', available: 7, reserved: 1 },
  });
  for (const body of [{}, { available: '7' }, { available: 1.5 }, { available: 2 ** 32 + 5 }]) {
    expect((await send('PUT', '/api/admin/stock/known', body)).status).toBe(400);
  }
});

const USER = [CUSTOMER.sub, CUSTOMER.email];
const LINES = [{ productId: 'known', quantity: 2 }];

test('reads, changes and clears the cart of the user', async () => {
  const items = [{ productId: 'known', quantity: 2 }];
  expect(await get('/api/cart')).toEqual({ status: 200, body: { items } });
  const answer = await send('PUT', '/api/cart/items/known', { quantity: 2 });
  expect(answer).toEqual({ status: 200, body: { items } });
  expect(await call('/api/cart', { method: 'DELETE' })).toEqual({
    status: 200,
    body: { items: [] },
  });
  expect(cartCalls).toEqual([
    ['get', CUSTOMER.sub],
    [{ productId: 'known', quantity: 2 }, CUSTOMER.sub],
    ['clear', CUSTOMER.sub],
  ]);
  for (const body of [undefined, {}, { quantity: '2' }, { quantity: 1.5 }]) {
    expect((await send('PUT', '/api/cart/items/known', body)).status).toBe(400);
  }
});

test('creates an order for the user, then clears the cart', async () => {
  const body = { lines: LINES, paymentMethod: 'test_declined' };
  const answer = await send('POST', '/api/checkout', body, { 'Idempotency-Key': 'key-1' });
  expect(answer).toEqual({ status: 201, body: ORDER_JSON });
  const paymentMethod = PaymentMethod.PAYMENT_METHOD_TEST_DECLINED;
  expect(received).toEqual({
    request: { idempotencyKey: 'key-1', lines: LINES, paymentMethod },
    user: USER,
  });
  expect(cartCalls).toEqual([['clear', CUSTOMER.sub]]);
});

test('without cart, the order is still created', async () => {
  cartIsDown = true;
  const body = { lines: LINES, paymentMethod: 'test_success' };
  expect(await send('POST', '/api/checkout', body)).toEqual({ status: 201, body: ORDER_JSON });
  expect(cartCalls).toHaveLength(1);
});

test.each([
  ['no body', undefined],
  ['no lines', { paymentMethod: 'test_success' }],
  ['an empty line', { lines: [null], paymentMethod: 'test_success' }],
  ['half a card', { lines: [{ productId: 'a', quantity: 0.5 }], paymentMethod: 'test_success' }],
  [
    'a huge quantity',
    { lines: [{ productId: 'a', quantity: 2 ** 32 + 1 }], paymentMethod: 'test_success' },
  ],
  ['no payment method', { lines: LINES }],
  ['an unknown payment method', { lines: LINES, paymentMethod: 'gold' }],
])('a checkout with %s is a 400', async (_name, body) => {
  expect(await send('POST', '/api/checkout', body)).toMatchObject({
    status: 400,
    body: { error: { code: 'INVALID_ARGUMENT' } },
  });
  expect(cartCalls).toEqual([]);
});

test('lists the orders of the user', async () => {
  expect(await get('/api/orders?page=2')).toEqual({
    status: 200,
    body: { orders: [ORDER_JSON], total: 1 },
  });
  expect(received).toEqual({ request: { page: 2, pageSize: 24 }, user: USER });
});

test('returns an order with its payment', async () => {
  const payment = {
    id: 'p',
    status: 'FAILED',
    amountCents: 500,
    reason: 'card_declined',
    createdAt: ORDER_JSON.createdAt,
  };
  expect(await get('/api/orders/paid')).toEqual({ status: 200, body: { ...ORDER_JSON, payment } });
  expect(received.user).toEqual(USER);
  expect(await get('/api/orders/unpaid')).toMatchObject({ status: 200, body: { payment: null } });
  expect((await get('/api/orders/other')).status).toBe(404);
  expect((await get('/api/orders/broken')).status).toBe(500);
});

test('shows the auctions to everyone, and tells auction who is logged in', async () => {
  const list = { status: 200, body: { auctions: [AUCTION_JSON], total: 1 } };
  expect(await get('/api/auctions?productId=known&page=2&pageSize=1')).toEqual(list);
  expect(received).toEqual({ request: { productId: 'known', page: 2, pageSize: 1 }, user: USER });
  expect(await get('/api/auctions/open')).toEqual({
    status: 200,
    body: {
      ...AUCTION_JSON,
      status: 'CLOSED',
      bids: [{ amountCents: 250, isMine: true, createdAt: AUCTION_JSON.endsAt }],
    },
  });
  expect(received).toEqual({ request: { id: 'open' }, user: USER });

  user = undefined;
  expect(await get('/api/auctions')).toEqual(list);
  expect(received).toEqual({ request: { productId: '', page: 1, pageSize: 24 }, user: [] });
  // A login that does not work any more.
  const headers = { cookie: 'access_token=wrong' };
  expect((await fetch(`${url}/api/auctions/open`, { headers })).status).toBe(200);
  expect(received.user).toEqual([]);
});

test('makes an offer for the user', async () => {
  const path = '/api/auctions/open/bids';
  expect(await send('POST', path, { amountCents: 300 })).toEqual({
    status: 201,
    body: AUCTION_JSON,
  });
  expect(received).toEqual({ request: { auctionId: 'open', amountCents: 300 }, user: USER });
  expect(await send('POST', path, { amountCents: 250 })).toMatchObject({
    status: 409,
    body: { error: { message: 'too low' } },
  });
  for (const body of [undefined, {}, { amountCents: '300' }, { amountCents: 300.5 }]) {
    expect((await send('POST', path, body)).status).toBe(400);
  }
  user = undefined;
  expect((await send('POST', path, { amountCents: 300 })).status).toBe(401);
});

test('an admin opens an auction, for some time', async () => {
  const body = { productId: 'known', startCents: 100, durationSeconds: 60 };
  expect((await send('POST', '/api/admin/auctions', body)).status).toBe(403);
  user = ADMIN;
  const answer = await send('POST', '/api/admin/auctions', body);
  expect(answer).toEqual({ status: 201, body: AUCTION_JSON });
  const { endsAt, ...request } = received.request as { endsAt: { seconds: number } };
  expect(request).toEqual({ productId: 'known', startCents: 100 });
  expect(Math.abs(endsAt.seconds - Date.now() / 1000 - 60)).toBeLessThan(5);
  for (const wrong of [undefined, {}, { ...body, startCents: 1.5 }, { ...body, productId: 1 }]) {
    expect((await send('POST', '/api/admin/auctions', wrong)).status).toBe(400);
  }
});

test('an admin puts a card back on sale, unless it has an open auction', async () => {
  const path = (id: string) => `/api/admin/products/${id}/sale-mode`;
  expect((await send('PUT', path('closed'), { saleMode: 'direct' })).status).toBe(403);
  user = ADMIN;
  expect(await send('PUT', path('closed'), { saleMode: 'direct' })).toEqual({
    status: 200,
    body: { id: 'closed', saleMode: 'direct' },
  });
  expect((await send('PUT', path('never'), { saleMode: 'direct' })).status).toBe(200);
  expect(await send('PUT', path('known'), { saleMode: 'direct' })).toMatchObject({
    status: 409,
    body: { error: { code: 'ALREADY_EXISTS' } },
  });
  for (const body of [undefined, {}, { saleMode: 'auction' }]) {
    expect((await send('PUT', path('closed'), body)).status).toBe(400);
  }
  expect(saleModes).toEqual([
    { id: 'closed', saleMode: SaleMode.SALE_MODE_DIRECT },
    { id: 'never', saleMode: SaleMode.SALE_MODE_DIRECT },
  ]);
});

test.each([
  ['INVALID_ARGUMENT', 400],
  ['UNAUTHENTICATED', 401],
  ['PERMISSION_DENIED', 403],
  ['NOT_FOUND', 404],
  ['ALREADY_EXISTS', 409],
  ['FAILED_PRECONDITION', 409],
])('the gRPC error %s is a %i', async (code, http) => {
  expect(await get(`/api/products/${code}`)).toEqual({
    status: http,
    body: { error: { code, message: `the reason of ${code}` } },
  });
});

test.each(['?page=abc', '?page=1.7', '?pageSize='])('"%s" is a 400', async (query) => {
  expect(await get(`/api/products${query}`)).toMatchObject({
    status: 400,
    body: { error: { code: 'INVALID_ARGUMENT' } },
  });
});

test('an unknown route is a 404', async () => {
  expect(await get('/api/nothing')).toMatchObject({
    status: 404,
    body: { error: { code: 'NOT_FOUND' } },
  });
});

test('an internal error is a 500 that reveals nothing', async () => {
  const { status, body } = await get('/api/products/crash');
  expect(status).toBe(500);
  expect(body.error.code).toBe('INTERNAL');
  expect(JSON.stringify(body)).not.toContain('secret');
});

test('a service that does not answer in 2 seconds is a 503', async () => {
  const start = Date.now();
  expect(await get('/api/products/slow')).toMatchObject({
    status: 503,
    body: { error: { code: 'DEADLINE_EXCEEDED' } },
  });
  expect(Date.now() - start).toBeLessThan(2_800);
});

test('serves an image that the browser can keep', async () => {
  const response = await fetch(`${url}/api/images/a-1.webp`);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/webp');
  expect(response.headers.get('cache-control')).toContain('max-age=2592000');
  expect(await response.text()).toBe('image');
});

test.each([
  ['missing.webp', 404],
  // The bucket has these two, but the gateway does not ask for them.
  ['a-1.png', 404],
  ['..%2Fother%2Fa-1.webp', 404],
  ['broken.webp', 500],
  ['frozen.webp', 500],
])('the image %s is a %i that the browser does not keep', { timeout: 8_000 }, async (key, http) => {
  const response = await fetch(`${url}/api/images/${key}`);
  expect(response.status).toBe(http);
  expect(response.headers.get('cache-control')).toBeNull();
  expect(await response.json()).toHaveProperty('error.code');
});

// Last: it stops the fake catalog.
test('a service that is down is a 503 that does not reveal its address', async () => {
  await catalog.close();
  const { status, body } = await get('/api/products/known');
  expect(status).toBe(503);
  expect(body.error.code).toBe('UNAVAILABLE');
  expect(JSON.stringify(body)).not.toContain('50940');
});

test('each request has its own trace, even at the same time', async () => {
  const ids = ['trace-1', 'trace-2', 'trace-3'];
  await Promise.all(ids.map((id) => get(`/api/orders/${id}`)));
  const found = ids.map((id) => traceIds[id]);
  expect(found.every((id) => /^[0-9a-f]{32}$/.test(id))).toBe(true);
  expect(new Set(found).size).toBe(3);

  await vi.waitFor(() => expect(sentTraces).toContain(found[2]), SENT);
  expect(sentTraces).toContain('"name":"GET /api/orders/:id"');
}, 10_000);
