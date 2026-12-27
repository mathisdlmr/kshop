import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { type AddressInfo, createServer, type Socket } from 'node:net';
import { UnreadableError } from '@kshop/nest-kit';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { PrismaClient } from './generated/prisma/client.js';
import { NotificationConsumer } from './notification.consumer.js';
import { NotificationModule } from './notification.module.js';

// The whole service, with a real PostgreSQL and a real mail server that keeps the emails. The
// messages are given to the consumer directly: RabbitMQ is tested in packages/nest-kit.
const EXAMPLE = JSON.parse(readFileSync('../../contracts/events/notification.send.json', 'utf8'));
let postgres: StartedPostgreSqlContainer;
let mailpit: StartedTestContainer;
let app: INestApplicationContext;
let mailbox: string;

beforeAll(async () => {
  [postgres, mailpit] = await Promise.all([
    new PostgreSqlContainer('postgres:18-alpine').start(),
    new GenericContainer('axllent/mailpit:v1.35.1')
      .withExposedPorts(1025, 8025)
      .withWaitStrategy(Wait.forHttp('/readyz', 8025))
      .start(),
  ]);
  mailbox = `http://${mailpit.getHost()}:${mailpit.getMappedPort(8025)}/api/v1`;
  Object.assign(process.env, {
    NOTIFICATION_DATABASE_URL: postgres.getConnectionUri(),
    SMTP_URL: `smtp://${mailpit.getHost()}:${mailpit.getMappedPort(1025)}`,
    EMAIL_FROM: 'kshop <shop@example.com>',
    RABBITMQ_URL: 'amqp://127.0.0.1:1', // nobody answers there
    RETRY_MIN_MS: '1',
    RETRY_MAX_MS: '1',
  });
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy']);
  app = await NestFactory.createApplicationContext(NotificationModule, { logger: false });
});

beforeEach(() => fetch(`${mailbox}/messages`, { method: 'DELETE' }));

afterAll(async () => {
  await app?.close();
  await Promise.all([postgres?.stop(), mailpit?.stop()]);
});

const receive = (data: object, { id = randomUUID() as string, on = app } = {}) =>
  on.get(NotificationConsumer).handle({ ...EXAMPLE, id, data: { ...EXAMPLE.data, ...data } });
const emails = async () => (await (await fetch(`${mailbox}/messages`)).json()).messages;

test('sends the email of the example shared with order, once', async () => {
  const id = randomUUID();
  await receive({}, { id });
  await receive({}, { id });

  const [email, ...others] = await emails();
  expect(others).toEqual([]);
  expect(email).toMatchObject({
    From: { Name: 'kshop', Address: 'shop@example.com' },
    To: [{ Address: 'customer@example.com' }],
    Subject: 'Commande 1f0c9a11 confirmée',
  });
  const { Text } = await (await fetch(`${mailbox}/message/${email.ID}`)).json();
  const text = Text.replace(/[\u00a0\u202f]/g, ' '); // the spaces before the € sign
  expect(text).toContain('- First card × 2 : 1,00 €');
  expect(text).toContain('Total : 1,50 €');
});

test.each([
  ['no address', { to: undefined }],
  ['an unknown template', { template: 'nope' }],
  ['a template of Object', { template: 'toString' }],
  ['no params', { params: undefined }],
  ['a missing price', { params: { ...EXAMPLE.data.params, total_cents: undefined } }],
])('a message with %s goes to the DLQ, and nothing is sent', async (_name, data) => {
  await expect(receive(data)).rejects.toThrow(UnreadableError);
  expect(await emails()).toEqual([]);
});

test('a refused address is tried again, and does not appear in the logs', async () => {
  const error = await receive({ to: 'not an address@' }).catch((e) => e);
  expect(error).not.toBeInstanceOf(UnreadableError);
  // Nothing more: the text of nodemailer can contain the address.
  expect(error.message).toBe('email not sent: EENVELOPE, SMTP undefined');
});

test('a mail server that does not answer is an error after 5 seconds, then the email leaves', async () => {
  const sockets: Socket[] = [];
  const frozen = createServer((socket) => sockets.push(socket));
  await new Promise<void>((resolve) => frozen.listen(0, '127.0.0.1', resolve));
  const goodUrl = process.env.SMTP_URL;
  process.env.SMTP_URL = `smtp://127.0.0.1:${(frozen.address() as AddressInfo).port}`;
  const other = await NestFactory.createApplicationContext(NotificationModule, { logger: false });
  process.env.SMTP_URL = goodUrl;

  const id = randomUUID();
  const start = Date.now();
  await expect(receive({}, { id, on: other })).rejects.toThrow('email not sent');
  expect(Date.now() - start).toBeLessThan(7_000);
  expect(await app.get(PrismaClient).processedMessage.count({ where: { id } })).toBe(0);
  await receive({}, { id });
  expect(await emails()).toHaveLength(1);

  sockets.forEach((socket) => socket.destroy());
  frozen.close();
  await other.close();
}, 20_000);
