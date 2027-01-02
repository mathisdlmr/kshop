import { afterEach, expect, test, vi } from 'vitest';
import {
  findBanner,
  findCart,
  findRecommendations,
  getCart,
  getProduct,
  getProductsById,
  getShop,
  getUser,
  getValues,
} from './api';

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

test.each([400, 403, 404])('a %i shows the "not found" page', async (status) => {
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

test('without cart, the pages know that the quantities are unknown', async () => {
  const items = [{ productId: '1', quantity: 2 }];
  vi.stubGlobal('fetch', async () => Response.json({ items }));
  expect(await findCart()).toEqual(new Map([['1', 2]]));

  // The visitor is logged in, but cart is down.
  vi.stubGlobal('fetch', async (url: string) =>
    url.endsWith('/me') ? Response.json({}) : new Response('', { status: 503 }),
  );
  expect(await findCart()).toBeUndefined();
  await expect(getCart()).rejects.toThrow('HTTP 503');

  vi.stubGlobal('fetch', async () => new Response('', { status: 401 }));
  expect(await findCart()).toBeUndefined();
  await expect(getCart()).rejects.toMatchObject({
    digest: expect.stringContaining('login?to=%2Fcart'),
  });
});

const NOTHING = { q: '', category: '', filters: [], sort: '', page: 1 };
const answer = (from: string) =>
  Response.json({ products: [from], total: 1, categories: ['all'], facets: [from] });

test('the shop shows the catalog, then what search finds', async () => {
  const fetch = vi.fn(async (url: string) =>
    answer(url.includes('/api/search') ? 'search' : 'catalog'),
  );
  vi.stubGlobal('fetch', fetch);
  const shop = { total: 1, categories: ['all'], facets: ['search'] };
  expect(await getShop({ ...NOTHING, category: 'A' }, ['a', 'b'])).toEqual({
    ...shop,
    products: ['catalog'],
  });
  expect(fetch).toHaveBeenCalledWith(
    expect.stringMatching(/\/api\/search\?category=A&pageSize=24&facets=a,b$/),
    expect.anything(),
  );
  for (const asked of [{ q: 'x' }, { filters: ['a:1'] }, { sort: 'name' }]) {
    expect(await getShop({ ...NOTHING, ...asked }, [])).toEqual({ ...shop, products: ['search'] });
  }
});

test('a chosen value stays in the list even when no product has it', () => {
  const rare = { value: 'Rare', productCount: 2 };
  const facets = [{ key: 'rarity', values: [rare] }];
  expect(getValues(facets, 'rarity', ['rarity:Rare', 'rarity:a:b', 'types:Fire'])).toEqual([
    rare,
    { value: 'a:b', productCount: 0 },
  ]);
  expect(getValues([], 'types', ['types:Fire'])).toEqual([{ value: 'Fire', productCount: 0 }]);
});

test('without search, the shop stays open until the visitor searches', async () => {
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('/api/search') ? new Response('', { status: 503 }) : answer('catalog'),
  );
  expect(await getShop(NOTHING, [])).toMatchObject({ products: ['catalog'], facets: [] });
  await expect(getShop({ ...NOTHING, q: 'x' }, [])).rejects.toThrow('HTTP 503');
});

test('without analytics, the page is shown without recommendations', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ products: ['a'] }));
  expect(await findRecommendations('1')).toEqual(['a']);
  vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
  expect(await findRecommendations('1')).toEqual([]);
});

test('an empty cart asks for no product', async () => {
  const fetch = vi.fn(async () => Response.json({ products: [] }));
  vi.stubGlobal('fetch', fetch);
  expect(await getProductsById([])).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
  await getProductsById(['1', '2']);
  expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/by-ids\?ids=1,2$/), expect.anything());
});

test('the banner has four different products, all with a chosen badge', async () => {
  const fetch = vi.fn(async (url: string) => {
    const page = new URL(url, 'http://gateway').searchParams.get('page') ?? '1';
    return Response.json({ products: [{ id: page }], total: 5 });
  });
  vi.stubGlobal('fetch', fetch);
  const products = await findBanner(['rarity:Rare']);
  expect(new Set(products.map(({ id }) => id)).size).toBe(4);
  for (const [url] of fetch.mock.calls) expect(url).toContain('filter=rarity%3ARare');
});

test('the banner is empty without search', async () => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
  expect(await findBanner([])).toEqual([]);
});
