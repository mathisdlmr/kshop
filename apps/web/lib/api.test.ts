import { afterEach, expect, test, vi } from 'vitest';
import { getProduct } from './api';

afterEach(() => vi.unstubAllGlobals());

test('returns the product', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ id: '1' }));
  expect(await getProduct('1')).toEqual({ id: '1' });
});

test.each([400, 404])('a %i shows the "not found" page', async (status) => {
  vi.stubGlobal('fetch', async () => new Response('', { status }));
  await expect(getProduct('1')).rejects.toMatchObject({ digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
});

test('any other failure names the call for the logs', async () => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
  await expect(getProduct('1')).rejects.toThrow(/products\/1: HTTP 503/);
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('fetch failed');
  });
  await expect(getProduct('1')).rejects.toThrow(/products\/1 failed/);
});
