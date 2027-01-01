import { readdirSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';
import { config, proxy } from './proxy';

vi.stubEnv('GATEWAY_URL', 'http://gateway');
afterEach(() => vi.unstubAllGlobals());

const visit = (path: string, cookie: string) =>
  proxy(new NextRequest(`http://shop${path}`, { headers: { cookie } }));

test('sends /api to the gateway', async () => {
  const response = await visit('/api/orders?page=2', '');
  expect(response.headers.get('x-middleware-rewrite')).toBe('http://gateway/api/orders?page=2');
});

test('gives the renewed tokens to the browser', async () => {
  const headers = new Headers();
  headers.append('set-cookie', 'access_token=new');
  headers.append('set-cookie', 'refresh_token=new');
  const fetch = vi.fn(async () => new Response('{}', { headers }));
  vi.stubGlobal('fetch', fetch);
  const response = await visit('/orders', 'refresh_token=old');
  expect(response.headers.getSetCookie()).toEqual(['access_token=new', 'refresh_token=new']);

  // Nothing to renew.
  await visit('/orders', 'access_token=good; refresh_token=old');
  await visit('/orders', '');
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('shows the page even if the gateway is down', async () => {
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('fetch failed');
  });
  expect((await visit('/', 'refresh_token=old')).status).toBe(200);
});

test('every page renews the session', () => {
  const folders = readdirSync('app', { withFileTypes: true }).filter((entry) =>
    entry.isDirectory(),
  );
  const pages = folders.map(({ name }) => name).filter((name) => name !== 'healthz');
  expect(config.matcher.map((path) => path.split('/')[1])).toEqual(expect.arrayContaining(pages));
});
