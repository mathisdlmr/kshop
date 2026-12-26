import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { login } from './login.js';

// Buys a made-up card in the shop started by `docker compose --profile shop up -d --wait`.
const SHOP = 'http://localhost:4000/api';
const DATABASES = ['order', 'inventory', 'payment']; // those with an outbox
const WAIT = { timeout: 30_000, interval: 200 };
const productId = randomUUID();
let customer: string; // the cookies of each account
let admin: string;

beforeAll(async () => {
  customer = await login(SHOP, 'customer@example.com', 'customer');
  admin = await login(SHOP, 'admin@example.com', 'admin');
  sql(
    'catalog',
    `INSERT INTO products (id, sku, name, price_cents, image_url, category, sale_mode)
     VALUES ('${productId}', 'e2e-${productId}', 'E2E', 250, '/api/images/none.webp', 'E2E', 'direct')`,
  );
});

beforeEach(() => call('PUT', `/admin/stock/${productId}`, { available: 5 }, admin));

// Deletes the card and its orders. Only the ids in processed_messages stay.
afterAll(() => {
  const orders = sql('order', `SELECT order_id FROM order_lines WHERE product_id = '${productId}'`);
  const ids = orders.split('\n').map((id) => `'${id}'`);
  for (const database of DATABASES) {
    sql(database, `DELETE FROM outbox WHERE payload->'data'->>'order_id' IN (${ids})`);
    // The email of an order names it one level deeper.
    sql(database, `DELETE FROM outbox WHERE payload#>>'{data,params,order_id}' IN (${ids})`);
  }
  sql('order', `DELETE FROM order_lines WHERE product_id = '${productId}'`);
  sql('order', `DELETE FROM orders WHERE id::text IN (${ids})`);
  sql('payment', `DELETE FROM payments WHERE order_id::text IN (${ids})`);
  sql('inventory', `DELETE FROM reservations WHERE product_id = '${productId}'`);
  sql('inventory', `DELETE FROM stock WHERE product_id = '${productId}'`);
  sql('catalog', `DELETE FROM products WHERE id = '${productId}'`);
});

test('an accepted payment confirms the order and sells the cards', async () => {
  const id = await buy(2, 'test_success');
  await waitForOrder(id, { status: 'CONFIRMED', payment: { status: 'SUCCEEDED' } });
  await waitForStock({ available: 3, reserved: 0 });

  // Another account does not see it.
  await expect(call('GET', `/orders/${id}`, undefined, admin)).rejects.toThrow('404');
  const { orders } = await call('GET', '/orders', undefined, admin);
  expect(orders).not.toContainEqual(expect.objectContaining({ id }));

  // Every message of the order belongs to the same trace.
  const traces = DATABASES.flatMap((database) =>
    sql(
      database,
      `SELECT split_part(traceparent, '-', 2) FROM outbox WHERE payload->'data'->>'order_id' = '${id}'`,
    ).split('\n'),
  );
  expect(traces).toHaveLength(5);
  expect(new Set(traces)).toEqual(new Set([expect.stringMatching(/^[0-9a-f]{32}$/)]));
});

test('a declined payment cancels the order and gives the cards back', async () => {
  const id = await buy(2, 'test_declined');
  await waitForOrder(id, { status: 'CANCELLED', payment: { status: 'FAILED' } });
  await waitForStock({ available: 5, reserved: 0 });
});

test('messages received twice change nothing', async () => {
  const confirmed = await buy(1, 'test_success');
  const cancelled = await buy(1, 'test_declined');
  const mine = `payload->'data'->>'order_id' IN ('${confirmed}', '${cancelled}')`;
  await waitForOrder(confirmed, { status: 'CONFIRMED' });
  await waitForOrder(cancelled, { status: 'CANCELLED' });
  await waitForStock({ available: 4, reserved: 0 });
  const before = await state();
  // Three messages from order, one from inventory and one from payment, for each of the two orders.
  expect(before.messages).toEqual(['6', '2', '2']);

  // As if each relay had stopped after sending the messages, but before marking them as sent.
  for (const database of DATABASES) {
    sql(database, `UPDATE outbox SET sent_at = NULL WHERE ${mine}`);
  }
  for (const database of DATABASES) {
    const unsent = `SELECT count(*) FROM outbox WHERE sent_at IS NULL AND ${mine}`;
    await vi.waitFor(() => expect(sql(database, unsent)).toBe('0'), WAIT);
  }

  expect(await state()).toEqual(before);

  // The new messages would show a second reservation or payment, and the queues a failed one.
  async function state() {
    await sleep(6_000); // RabbitMQ refreshes its counters every 5 seconds
    return {
      orders: [
        await call('GET', `/orders/${confirmed}`),
        await call('GET', `/orders/${cancelled}`),
      ],
      stock: stock(),
      messages: DATABASES.map((name) => sql(name, `SELECT count(*) FROM outbox WHERE ${mine}`)),
      queues: compose('rabbitmq', 'rabbitmqctl', '-s', 'list_queues', 'name', 'messages')
        .split('\n')
        .sort(),
    };
  }
});

async function buy(quantity: number, paymentMethod: string): Promise<string> {
  const { id } = await call('POST', '/checkout', {
    lines: [{ productId, quantity }],
    paymentMethod,
  });
  return id;
}

async function call(method: string, path: string, body?: object, cookie = customer) {
  const response = await fetch(SHOP + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), cookie },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
  return JSON.parse(text);
}

function waitForOrder(id: string, expected: object) {
  return vi.waitFor(
    async () => expect(await call('GET', `/orders/${id}`)).toMatchObject(expected),
    WAIT,
  );
}

// The stock follows the order a little later, with another message.
function waitForStock(expected: object) {
  return vi.waitFor(() => expect(stock()).toEqual(expected), WAIT);
}

// From the database: the shop only shows what is available.
function stock() {
  const row = sql(
    'inventory',
    `SELECT available, reserved FROM stock WHERE product_id = '${productId}'`,
  );
  const [available, reserved] = row.split('|').map(Number);
  return { available, reserved };
}

// Each database belongs to a user of the same name.
function sql(database: string, query: string) {
  return compose('postgres', 'psql', '-qAt', '-U', database, '-d', database, '-c', query);
}

function compose(service: string, ...command: string[]) {
  const args = ['compose', 'exec', '-T', service, ...command];
  return execFileSync('docker', args, { encoding: 'utf8', timeout: 15_000 }).trim();
}
