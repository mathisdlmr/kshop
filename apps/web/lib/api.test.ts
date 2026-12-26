import { afterEach, expect, test, vi } from 'vitest';
import { getProduct, getUser } from './api';

// Next.js only gives the cookies while it renders a page.
vi.mock('next/headers', () => ({
  cookies: async () => ({ has: () => true, toString: () => 'refresh_token=mine' }),
}));

afterEach(() => vi.unstubAllGlobals());

test('returns the product', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ id: '1' }));
  expect(await getProduct('1')).toEqual({ id: '1' });
});

test('asks for the page as the visitor', async () => {
  const fetch = vi.fn(async () => Response.json({}));
  vi.stubGlobal('fetch', fetch);
  await getProduct('1');
  const headers = { cookie: 'refresh_token=mine' };
  expect(fetch).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ headers }));
});

test('a 401 sends the visitor to the login', async () => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 401 }));
  await expect(getProduct('1')).rejects.toMatchObject({
    digest: expect.stringContaining('/api/auth/login'),
  });
});

test('the visitor is unknown when the session is over or cannot be checked', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ email: 'a@example.com' }));
  expect(await getUser()).toEqual({ email: 'a@example.com' });
  for (const status of [401, 503]) {
    vi.stubGlobal('fetch', async () => new Response('', { status }));
    expect(await getUser()).toBeUndefined();
  }
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('fetch failed');
  });
  expect(await getUser()).toBeUndefined();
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
