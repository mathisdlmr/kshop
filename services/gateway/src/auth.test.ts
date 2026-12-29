import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { type INestApplication, Module } from '@nestjs/common';
import { APP_FILTER, NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { AuthController } from './auth.controller.js';
import { ErrorFilter } from './error.filter.js';
import { Keycloak } from './keycloak.js';
import { CUSTOMER, startKeycloak } from './test/fake-keycloak.js';

@Module({
  controllers: [AuthController],
  providers: [Keycloak, { provide: APP_FILTER, useClass: ErrorFilter }],
})
class TestModule {}

let keycloak: Awaited<ReturnType<typeof startKeycloak>>;
let normalAnswer: typeof keycloak.answer;
let app: INestApplication;
let url: string;

beforeAll(async () => {
  keycloak = await startKeycloak();
  normalAnswer = keycloak.answer;
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl();
});

beforeEach(() => {
  keycloak.answer = normalAnswer;
  keycloak.calls.length = 0;
});

afterAll(async () => {
  await app?.close();
  keycloak?.close();
});

// `set` contains the cookies of the answer, with their options.
async function call(path: string, cookies: Record<string, string> = {}, method = 'GET') {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
  const response = await fetch(url + path, { method, headers: { cookie }, redirect: 'manual' });
  const set = response.headers.getSetCookie();
  return { response, status: response.status, location: response.headers.get('location'), set };
}

const DROPPED = [
  expect.stringMatching(/^access_token=;.*Expires=Thu, 01 Jan 1970/),
  expect.stringMatching(/^refresh_token=;.*Expires=Thu, 01 Jan 1970/),
];
const KEPT = [
  expect.stringMatching(/^access_token=ey.*Max-Age=300;.*HttpOnly; Secure; SameSite=Lax/),
  expect.stringMatching(/^refresh_token=refresh-2; Max-Age=1800;.*HttpOnly; Secure; SameSite=Lax/),
];

async function startLogin(query = '') {
  const { status, location, set } = await call(`/api/auth/login${query}`);
  expect(status).toBe(302);
  const cookies = Object.fromEntries(set.map((line) => line.split(';')[0].split('=')));
  return { query: new URL(location!).searchParams, cookies, location };
}

test.each([
  ['/orders?page=2', 'http://shop.example/orders?page=2'],
  ['//evil.example', 'http://shop.example'],
  ['/\\evil.example', 'http://shop.example'],
  ['https://evil.example/', 'http://shop.example'],
  ['http://', 'http://shop.example'],
])('after a login from "%s", the browser goes to %s', async (to, expected) => {
  const { query, cookies } = await startLogin(`?to=${encodeURIComponent(to)}`);
  const back = await call(`/api/auth/callback?code=abc&state=${query.get('state')}`, cookies);
  expect(back.location).toBe(expected);
});

test('a login ends with the tokens in cookies', async () => {
  const { query, cookies, location } = await startLogin();
  expect(location).toMatch('http://keycloak.example/realms/kshop/protocol/openid-connect/auth?');
  expect(query.get('redirect_uri')).toBe('http://shop.example/api/auth/callback');

  const back = await call(`/api/auth/callback?code=abc&state=${query.get('state')}`, cookies);
  expect(back).toMatchObject({ status: 302, location: 'http://shop.example/' });
  expect(back.set).toEqual(expect.arrayContaining(KEPT));

  const [{ endpoint, params }] = keycloak.calls;
  expect(endpoint).toBe('token');
  expect(params).toMatchObject({ code: 'abc', client_id: 'gateway', client_secret: 'secret' });
  const hash = createHash('sha256').update(params.code_verifier).digest('base64url');
  expect(hash).toBe(query.get('code_challenge'));
});

test.each([
  ['the state of someone else', 'code=abc&state=other', true],
  ['no state at all', 'code=abc', false],
  ['a cancelled login', 'error=access_denied', true],
])('%s logs nobody in', async (_name, query, withCookies) => {
  const { cookies } = await startLogin();
  const back = await call(`/api/auth/callback?${query}`, withCookies ? cookies : {});
  expect(back).toMatchObject({ status: 302, location: 'http://shop.example/' });
  expect(back.set.join()).not.toContain('access_token');
  expect(keycloak.calls).toEqual([]);
});

test('a valid token gives the user, without calling Keycloak', async () => {
  const { response, set } = await call('/api/auth/me', { access_token: await keycloak.token() });
  expect(await response.json()).toEqual({ email: CUSTOMER.email, isAdmin: false });
  expect(set).toEqual([]);
  expect(keycloak.calls).toEqual([]);
});

test.each([
  ['no token', undefined],
  ['a token signed by someone else', { forged: true }],
  ['an expired token', { expiresIn: '-1s' }],
  ['a token from another realm', { iss: 'http://keycloak.example/realms/other' }],
  ['a token for another application', { aud: 'account' }],
])('%s is a 401', async (_name, options) => {
  const cookies = options && { access_token: await keycloak.token(CUSTOMER, options) };
  expect((await call('/api/auth/me', cookies)).status).toBe(401);
});

test('an expired token is renewed', async () => {
  const access_token = await keycloak.token(CUSTOMER, { expiresIn: '-1s' });
  for (const cookies of [{ access_token, refresh_token: 'refresh-1' }, { refresh_token: 'r' }]) {
    const { response, set } = await call('/api/auth/me', cookies as Record<string, string>);
    expect(await response.json()).toMatchObject({ email: CUSTOMER.email });
    expect(set).toEqual(KEPT);
  }
  expect(keycloak.calls[0].params).toMatchObject({
    grant_type: 'refresh_token',
    refresh_token: 'refresh-1',
  });
});

test('when the session is over, the cookies are dropped', async () => {
  keycloak.answer = (_params, response) =>
    response.writeHead(400).end('{"error":"invalid_grant","error_description":"not active"}');
  const { status, set } = await call('/api/auth/me', { refresh_token: 'old' });
  expect(status).toBe(401);
  expect(set).toEqual(DROPPED);
});

test('when Keycloak is broken, the answer is a 503 and the cookies stay', async () => {
  keycloak.answer = (_params, response) => response.writeHead(502).end('secret detail');
  const { response, status, set } = await call('/api/auth/me', { refresh_token: 'refresh-1' });
  expect(status).toBe(503);
  expect(set).toEqual([]);
  expect(await response.text()).not.toContain('secret detail');
});

test('a logout drops the cookies and ends the session', async () => {
  const answer = await call('/api/auth/logout', { refresh_token: 'refresh-1' }, 'POST');
  expect(answer).toMatchObject({ status: 303, location: 'http://shop.example', set: DROPPED });
  expect(keycloak.calls).toMatchObject([
    { endpoint: 'logout', params: { refresh_token: 'refresh-1' } },
  ]);

  keycloak.answer = (_params, response) => response.writeHead(400).end('{"error":"invalid_grant"}');
  const again = await call('/api/auth/logout', { refresh_token: 'old' }, 'POST');
  expect(again).toMatchObject({ status: 303, set: DROPPED });

  // A link cannot do it.
  expect((await call('/api/auth/logout')).status).toBe(404);
});
