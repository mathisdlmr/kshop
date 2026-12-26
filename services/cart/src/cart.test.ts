import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Metadata, status } from '@grpc/grpc-js';
import { CART_SERVICE_NAME, type CartServiceClient } from '@kshop/contracts/cart';
import { grpcOptions } from '@kshop/nest-kit';
import type { INestMicroservice } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ClientGrpcProxy } from '@nestjs/microservices';
import { firstValueFrom, type Observable } from 'rxjs';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { CartModule } from './cart.module.js';
import { CartService } from './cart.service.js';

// The whole service, called over gRPC, with a real Redis.
const URL = '127.0.0.1:50955';
const CARD = 'aaaaaaaa-0000-7000-8000-000000000001';
const OTHER_CARD = 'aaaaaaaa-0000-7000-8000-000000000002';
const WEEK = 7 * 24 * 60 * 60;
let redis: StartedTestContainer;
let app: INestMicroservice;
let client: ClientGrpcProxy;
let cart: CartServiceClient;
let user: Metadata;

beforeAll(async () => {
  redis = await new GenericContainer('redis:8.12-alpine').withExposedPorts(6379).start();
  process.env.REDIS_URL = `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`;
  const options = grpcOptions('cart', URL);
  app = await NestFactory.createMicroservice(CartModule, { ...options, logger: false });
  await app.listen();
  client = new ClientGrpcProxy(options.options);
  cart = client.getService(CART_SERVICE_NAME);
});

// A new user for each test: always an empty cart.
beforeEach(() => {
  user = new Metadata();
  user.set('x-user-id', randomUUID());
});

afterAll(async () => {
  client?.close();
  await app?.close();
  await redis?.stop();
});

const set = async (productId: string, quantity: number) =>
  (await firstValueFrom(cart.setItem({ productId, quantity }, user))).items;
const get = async () => (await firstValueFrom(cart.getCart({}, user))).items ?? [];
const codeOf = (call: Observable<unknown>) =>
  firstValueFrom(call).then(
    () => status.OK,
    (error) => error.code,
  );

async function redisCli(...command: string[]) {
  return (await redis.exec(['redis-cli', ...command])).output.trim();
}
const cartKey = () => `cart:${user.get('x-user-id')[0]}`;

test('fills, changes and clears a cart', async () => {
  expect(await get()).toEqual([]);
  await set(OTHER_CARD, 1);
  await set(CARD, 2);
  // The quantity is replaced, not added.
  expect(await set(CARD, 3)).toEqual([
    { productId: CARD, quantity: 3 },
    { productId: OTHER_CARD, quantity: 1 },
  ]);
  await set(CARD, 0);
  expect(await get()).toEqual([{ productId: OTHER_CARD, quantity: 1 }]);
  await firstValueFrom(cart.clearCart({}, user));
  expect(await get()).toEqual([]);
});

test('each user has their own cart', async () => {
  await set(CARD, 1);
  user = new Metadata();
  user.set('x-user-id', 'someone-else');
  expect(await get()).toEqual([]);
});

test('a cart lasts 7 days after its last change', async () => {
  await set(CARD, 1);
  await redisCli('EXPIRE', cartKey(), '100');
  await get();
  expect(Number(await redisCli('TTL', cartKey()))).toBeLessThanOrEqual(100);
  await set(CARD, 2);
  expect(Number(await redisCli('TTL', cartKey()))).toBeGreaterThan(WEEK - 60);

  await redisCli('PEXPIRE', cartKey(), '1');
  await sleep(20);
  expect(await get()).toEqual([]);
});

test('a cart holds 100 different products', async () => {
  const id = (n: number) => `aaaaaaaa-0000-7000-8000-${String(n).padStart(12, '0')}`;
  for (let n = 1; n <= 100; n++) await set(id(n), 1);
  expect(await codeOf(cart.setItem({ productId: id(101), quantity: 1 }, user))).toBe(
    status.FAILED_PRECONDITION,
  );
  // The products already there can still change.
  expect(await set(id(1), 5)).toHaveLength(100);
});

test.each([
  ['a malformed id', 'nope', 1],
  ['a negative quantity', CARD, -1],
  ['a quantity over 99', CARD, 100],
])('refuses %s', async (_name, productId, quantity) => {
  expect(await codeOf(cart.setItem({ productId, quantity }, user))).toBe(status.INVALID_ARGUMENT);
});

test('refuses a call without a user', async () => {
  const nobody = new Metadata();
  for (const call of [
    cart.getCart({}, nobody),
    cart.setItem({ productId: CARD, quantity: 1 }, nobody),
    cart.clearCart({}, nobody),
  ]) {
    expect(await codeOf(call)).toBe(status.UNAUTHENTICATED);
  }
});

test('when Redis is frozen, a command fails quickly and calls work again afterwards', async () => {
  await set(CARD, 1);
  // Redis keeps the connection but does not answer for 3 seconds.
  await redisCli('CLIENT', 'PAUSE', '3000');
  const start = Date.now();
  await expect(app.get(CartService).checkRedis()).rejects.toThrow();
  expect(Date.now() - start).toBeLessThan(2_000);
  await vi.waitFor(async () => expect(await get()).toHaveLength(1), { timeout: 8_000 });
}, 15_000);
