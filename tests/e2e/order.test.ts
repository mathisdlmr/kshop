import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { saveCard } from './catalog.js';
import { deleteAccount, login, register } from './login.js';

// Buys made-up cards in the shop started by `docker compose --profile shop up -d --wait`.
const SHOP = 'http://localhost:4000/api';
const MAILPIT = 'http://localhost:8026/api/v1';
const DATABASES = ['order', 'inventory', 'payment']; // those with an outbox
const WAIT = { timeout: 30_000, interval: 200 };
const run = randomUUID();
const CARD = { sku: `e2e-${run}`, name: 'Zorglubine E2E' };
const OTHER_CARD = { sku: `e2e-${run}-2`, name: 'Bulgroz E2E' };
let productId: string;
let otherId: string;
const newcomer = `e2e-${run}@example.com`; // the account that a test creates
let customer: string; // the cookies of each account
let admin: string;

beforeAll(async () => {
  customer = await login(SHOP, 'customer@example.com', 'customer');
  admin = await login(SHOP, 'admin@example.com', 'admin');
  productId = await saveCard(CARD.sku, CARD.name, 'DIRECT');
  otherId = await saveCard(OTHER_CARD.sku, OTHER_CARD.name, 'DIRECT');
});

beforeEach(async () => {
  await call('PUT', `/admin/stock/${productId}`, { available: 5 }, admin);
  await call('PUT', `/admin/stock/${otherId}`, { available: 5 }, admin);
});

// Deletes the cards, their orders with their emails, and the new account. The ids in
// processed_messages stay, and the events in Kafka too.
afterAll(async () => {
  if (!otherId) return; // beforeAll failed: its error is the one to read
  const orders = sql('order', `SELECT order_id FROM order_lines WHERE product_id = '${productId}'`);
  const ids = orders.split('\n').map((id) => `'${id}'`);
  const cards = `'${productId}', '${otherId}'`;
  for (const database of DATABASES) {
    sql(database, `DELETE FROM outbox WHERE payload->'data'->>'order_id' IN (${ids})`);
    // The email of an order names it one level deeper.
    sql(database, `DELETE FROM outbox WHERE payload#>>'{data,params,order_id}' IN (${ids})`);
  }
  const auctions = `SELECT id FROM auctions WHERE product_id IN (${cards})`;
  sql('auction', `DELETE FROM bids WHERE auction_id IN (${auctions})`);
  sql('auction', `DELETE FROM auctions WHERE product_id IN (${cards})`);
  sql('auction', `DELETE FROM outbox WHERE payload->'data'->>'product_id' IN (${cards})`);
  sql('order', `DELETE FROM order_lines WHERE product_id IN (${cards})`);
  sql('order', `DELETE FROM orders WHERE id::text IN (${ids})`);
  sql('payment', `DELETE FROM payments WHERE order_id::text IN (${ids})`);
  sql('inventory', `DELETE FROM reservations WHERE product_id IN (${cards})`);
  sql('inventory', `DELETE FROM stock WHERE product_id IN (${cards})`);
  sql('collection', `DELETE FROM owned_products WHERE product_id IN (${cards})`);
  sql('analytics', `DELETE FROM sales WHERE product_id IN (${cards})`);
  sql('analytics', `DELETE FROM orders WHERE id::text IN (${ids})`);
  await deleteAccount(newcomer);
  await searchEmails('E2E', 'DELETE'); // the name of the cards
  // Hidden first: this is how a card leaves the search.
  await saveCard(CARD.sku, CARD.name, 'HIDDEN');
  await saveCard(OTHER_CARD.sku, OTHER_CARD.name, 'HIDDEN');
  await vi.waitFor(async () => expect(await search('E2E')).toEqual([]), WAIT);
  sql('catalog', `DELETE FROM outbox WHERE payload->'data'->>'product_id' IN (${cards})`);
  sql('catalog', `DELETE FROM products WHERE id IN (${cards})`);
});

test('a newcomer registers, fills the cart, buys it and receives an email', async () => {
  const cookie = await register(SHOP, newcomer, 'a password');
  expect(await call('GET', '/auth/me', undefined, cookie)).toEqual({
    email: newcomer,
    isAdmin: false,
  });
  expect(await call('GET', '/cart', undefined, cookie)).toEqual({ items: [] });

  await call('PUT', `/cart/items/${productId}`, { quantity: 2 }, cookie);
  const { items } = await call('GET', '/cart', undefined, cookie);
  expect(items).toEqual([{ productId, quantity: 2 }]);
  const purchase = { lines: items, paymentMethod: 'test_success' };
  const { id } = await call('POST', '/checkout', purchase, cookie);
  expect(await call('GET', '/cart', undefined, cookie)).toEqual({ items: [] });

  // The email leaves once the order is confirmed.
  const { messages } = await vi.waitFor(async () => {
    const found = await (await searchEmails(`to:${newcomer}`)).json();
    expect(found.messages).toHaveLength(1);
    return found;
  }, WAIT);
  expect(messages[0].Subject).toBe(`Commande ${id.slice(-8)} confirmée`);
  expect(messages[0].Snippet).toContain(`${CARD.name} × 2`);
  expect(await call('GET', `/orders/${id}`, undefined, cookie)).toMatchObject({
    status: 'CONFIRMED',
    totalCents: 500,
  });
  await waitForStock({ available: 3, reserved: 0 });

  // Kafka brings the card to the collection a moment later. Another account does not get it.
  await vi.waitFor(async () => {
    const { products } = await call('GET', '/collection', undefined, cookie);
    expect(products).toEqual([expect.objectContaining({ productId, quantity: 2 })]);
  }, WAIT);
  const others = await call('GET', '/collection?category=E2E&pageSize=100', undefined, admin);
  expect(others.products).not.toContainEqual(expect.objectContaining({ productId }));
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
  expect(traces).toHaveLength(7);
  expect(new Set(traces)).toEqual(new Set([expect.stringMatching(/^[0-9a-f]{32}$/)]));
});

test('Kafka tells search, collection and analytics what happened', async () => {
  // With a typing mistake.
  await vi.waitFor(async () => expect(await search('zorgloubine')).toEqual([productId]), WAIT);

  // The two cards in the same order.
  const { id } = await call('POST', '/checkout', {
    lines: [productId, otherId].map((bought) => ({ productId: bought, quantity: 1 })),
    paymentMethod: 'test_success',
  });
  await vi.waitFor(async () => {
    const { products } = await call('GET', '/collection?category=E2E&pageSize=100');
    expect(products).toContainEqual(expect.objectContaining({ productId: otherId, quantity: 1 }));
    expect(await recommendations()).toEqual([otherId]);
    expect(sql('analytics', `SELECT status, total_cents FROM orders WHERE id = '${id}'`)).toBe(
      'CONFIRMED|500',
    );
  }, WAIT);
  const stats = await call('GET', '/admin/stats', undefined, admin);
  expect(stats.confirmedOrders).toBeGreaterThan(0);
  await expect(call('GET', '/admin/stats')).rejects.toThrow('403');

  // A hidden card can no longer be found nor recommended.
  await saveCard(OTHER_CARD.sku, OTHER_CARD.name, 'HIDDEN');
  await vi.waitFor(async () => expect(await search('bulgroz')).toEqual([]), WAIT);
  expect(await recommendations()).toEqual([]);

  async function recommendations() {
    const { products } = await call('GET', `/products/${productId}/recommendations`);
    return products.map((product: { id: string }) => product.id);
  }
});

test('a declined payment cancels the order and gives the cards back', async () => {
  const id = await buy(2, 'test_declined');
  await waitForOrder(id, { status: 'CANCELLED', payment: { status: 'FAILED' } });
  await waitForStock({ available: 5, reserved: 0 });
});

test('the best offer of an auction becomes one order', async () => {
  const auction = { productId, startCents: 100, durationSeconds: 3600 };
  await expect(call('POST', '/admin/auctions', auction)).rejects.toThrow('403');
  const { id } = await call('POST', '/admin/auctions', auction, admin);
  // Nobody can buy the card directly any more, nor put it back on sale.
  await expect(buy(1, 'test_success')).rejects.toThrow('409');
  const directly = () =>
    call('PUT', `/admin/products/${productId}/sale-mode`, { saleMode: 'direct' }, admin);
  await expect(directly()).rejects.toThrow('409');

  const offer = (amountCents: number, cookie: string) =>
    call('POST', `/auctions/${id}/bids`, { amountCents }, cookie);
  await expect(offer(99, customer)).rejects.toThrow('409');
  await offer(150, customer);
  // The same price at the same time: only one is accepted.
  const offers = await Promise.allSettled([offer(300, customer), offer(300, admin)]);
  const refused = offers.filter((result) => result.status === 'rejected');
  expect(refused.map(({ reason }) => String(reason))).toEqual([expect.stringContaining('409')]);
  const [winner, loser] = offers[0].status === 'fulfilled' ? [customer, admin] : [admin, customer];

  sql('auction', `UPDATE auctions SET ends_at = now() WHERE id = '${id}'`); // no need to wait an hour
  const order = await vi.waitFor(async () => {
    const [last] = await ordersOf(winner);
    expect(last).toMatchObject({ status: 'CONFIRMED', totalCents: 300 });
    return last;
  }, WAIT);
  expect(await call('GET', `/auctions/${id}`, undefined, winner)).toMatchObject({
    status: 'CLOSED',
    bestCents: 300,
    isMine: true,
  });
  await expect(offer(400, loser)).rejects.toThrow('409');
  await waitForStock({ available: 4, reserved: 0 });

  // As if the relay of auction had stopped before marking the message as sent.
  const mine = `payload->'data'->>'product_id' = '${productId}'`;
  expect(sql('auction', `SELECT count(*) FROM outbox WHERE ${mine}`)).toBe('1');
  sql('auction', `UPDATE outbox SET sent_at = NULL WHERE ${mine}`);
  const unsent = `SELECT count(*) FROM outbox WHERE sent_at IS NULL AND ${mine}`;
  await vi.waitFor(() => expect(sql('auction', unsent)).toBe('0'), WAIT);
  await sleep(2_000); // the time to create a second order, if it did
  expect(await ordersOf(winner)).toEqual([order]);
  expect(await ordersOf(loser)).toEqual([]);
  await directly();
  expect(await call('GET', `/products/${productId}`)).toMatchObject({ saleMode: 'direct' });

  // Those of 3 euros: the other tests buy the same card at another price.
  async function ordersOf(cookie: string) {
    const { orders } = await call('GET', '/orders', undefined, cookie);
    return orders.filter(
      ({ totalCents, lines }: { totalCents: number; lines: { productId: string }[] }) =>
        totalCents === 300 && lines[0].productId === productId,
    );
  }
});

test('messages received twice change nothing', async () => {
  const confirmed = await buy(1, 'test_success');
  const cancelled = await buy(1, 'test_declined');
  const mine = `payload->'data'->>'order_id' IN ('${confirmed}', '${cancelled}')`;
  await waitForOrder(confirmed, { status: 'CONFIRMED' });
  await waitForOrder(cancelled, { status: 'CANCELLED' });
  await waitForStock({ available: 4, reserved: 0 });
  const before = await state();
  // Five messages from order (two of them for Kafka), one from inventory and one from payment, for each of the two orders.
  expect(before.messages).toEqual(['10', '2', '2']);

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
      owned: sql('collection', `SELECT * FROM owned_products WHERE product_id = '${productId}'`),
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

// The ids of the cards of this test that the shop finds.
async function search(text: string) {
  const { products } = await call('GET', `/search?category=E2E&pageSize=100&q=${text}`);
  const ids = products.map((product: { id: string }) => product.id);
  return ids.filter((id: string) => id === productId || id === otherId);
}

// Mailpit keeps every email of the shop. DELETE removes those it finds.
async function searchEmails(query: string, method = 'GET') {
  const signal = AbortSignal.timeout(10_000);
  const response = await fetch(`${MAILPIT}/search?query=${query}`, { method, signal });
  if (!response.ok) throw new Error(`Mailpit: HTTP ${response.status}`);
  return response;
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
