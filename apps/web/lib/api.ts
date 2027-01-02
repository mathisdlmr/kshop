import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { collectionUrl, loginUrl, missingUrl, type ShopParams, shopQuery } from './format';

export interface Product {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  imageUrl: string;
  category: string;
  saleMode: 'direct' | 'auction' | 'hidden';
  // Only the theme knows the keys.
  attributes: Record<string, unknown>;
  // How many can be bought. Null: unknown, so it cannot be bought now.
  available: number | null;
}

interface ProductPage {
  products: Product[];
  total: number;
  categories: Category[];
}

export interface Category {
  name: string;
  productCount: number;
  imageUrl: string; // of its first product
  logoUrl: string; // empty without logo
}

// The values of an attribute, with their number of products.
export interface Facet {
  key: string;
  values: { value: string; productCount: number }[];
}

// The values to show for a filter. A chosen one stays there with 0 products, to be removed.
export function getValues(facets: Facet[], key: string, filters: string[]) {
  const values = facets.find((facet) => facet.key === key)?.values ?? [];
  const missing = filters
    .filter((filter) => filter.startsWith(`${key}:`))
    .map((filter) => ({ value: filter.slice(key.length + 1), productCount: 0 }))
    .filter(({ value }) => !values.some((found) => found.value === value));
  return [...values, ...missing];
}

export type Shop = ProductPage & { facets: Facet[] };

export interface OwnedProduct {
  productId: string;
  name: string;
  imageUrl: string;
  category: string;
  quantity: number;
}

interface Collection {
  products: OwnedProduct[];
  total: number; // different products, not copies
  categories: { name: string; ownedCount: number }[];
}

export interface Order {
  id: string;
  status: 'PENDING' | 'RESERVED' | 'CONFIRMED' | 'CANCELLED';
  cancelReason: '' | 'out_of_stock' | 'payment_declined';
  totalCents: number;
  createdAt: string;
  lines: {
    productId: string;
    name: string;
    imageUrl: string;
    unitPriceCents: number;
    quantity: number;
  }[];
}

export interface Auction {
  id: string;
  productId: string;
  name: string;
  imageUrl: string;
  category: string;
  status: 'OPEN' | 'CLOSED';
  startCents: number;
  bestCents: number; // 0 without any offer
  isMine: boolean; // the best offer comes from the visitor
  endsAt: string;
}

export interface Bid {
  amountCents: number;
  isMine: boolean;
  createdAt: string;
}

export interface User {
  email: string;
  isAdmin: boolean;
}

interface Stats {
  createdOrders: number;
  confirmedOrders: number;
  cancelledOrders: number;
  revenueCents: number;
  topProducts: { productId: string; name: string; quantity: number; revenueCents: number }[];
}

export const PAGE_SIZE = 24;

export function isSearch({ q, filters, sort }: ShopParams) {
  return q !== '' || filters.length > 0 || sort !== '';
}

// Four products of the banner, chosen at random. Without search, the page is shown without them.
export async function findBanner(filters: string[]) {
  const find = (page: number) =>
    get<{ products: Product[]; total: number }>(
      `/api/search${shopQuery({ filters, page }) || '?'}&pageSize=1`,
    );
  try {
    const { total } = await find(1);
    const pages = new Set<number>();
    while (pages.size < Math.min(4, total)) pages.add(1 + Math.floor(Math.random() * total));
    return (await Promise.all([...pages].map(find))).flatMap(({ products }) => products);
  } catch (error) {
    console.warn('page shown without the banner:', error);
    return [];
  }
}

// The products come from catalog, or from search once the visitor asks for something. Without
// search, the shop stays open, without its filters.
export async function getShop(params: ShopParams, facetKeys: string[]): Promise<Shop> {
  const query = shopQuery(params) || '?';
  const search = () =>
    get<Omit<Shop, 'categories'>>(
      `/api/search${query}&pageSize=${PAGE_SIZE}&facets=${facetKeys.join(',')}`,
    );
  if (isSearch(params)) {
    const [found, categories] = await Promise.all([search(), getCategories()]);
    return { ...found, categories };
  }
  const [page, { facets }] = await Promise.all([
    get<ProductPage>(`/api/products${query}&pageSize=${PAGE_SIZE}`),
    search().catch((error) => {
      console.warn('page shown without the filters:', error);
      return { facets: [] };
    }),
  ]);
  return { ...page, facets };
}

// The products of a cart, even those not sold any more.
export async function getProductsById(ids: string[]) {
  if (ids.length === 0) return [];
  return (await get<{ products: Product[] }>(`/api/products/by-ids?ids=${ids}`)).products;
}

export function getProduct(id: string) {
  return get<Product>(`/api/products/${encodeURIComponent(id)}`);
}

// The products often bought with this one. Without analytics, the page is shown without them.
export async function findRecommendations(id: string) {
  try {
    const path = `/api/products/${encodeURIComponent(id)}/recommendations`;
    return (await get<{ products: Product[] }>(path)).products;
  } catch (error) {
    console.warn('page shown without the recommendations:', error);
    return [];
  }
}

// Some products of the same category, with the same badge if there is one. Without search, the page
// is shown without them.
export async function findSimilar({ category, attributes }: Product, badgeKey: string) {
  const badge = attributes[badgeKey];
  const query = shopQuery({ category, filters: badge ? [`${badgeKey}:${badge}`] : [] });
  try {
    // 8: enough for 4 suggestions, without the product itself and 3 others.
    return (await get<{ products: Product[] }>(`/api/search${query}&pageSize=8`)).products;
  } catch (error) {
    console.warn('page shown without the similar products:', error);
    return [];
  }
}

// The products bought with this one, then similar ones, up to 4.
export function getSuggestions(id: string, bought: Product[], similar: Product[]) {
  const known = [id, ...bought.map((product) => product.id)];
  return [...bought, ...similar.filter((product) => !known.includes(product.id))].slice(0, 4);
}

// The open auctions first, the next one to end on top.
export function getAuctions(page: number) {
  return get<{ auctions: Auction[]; total: number }>(
    `/api/auctions?page=${page}&pageSize=${PAGE_SIZE}`,
  );
}

// With its 10 best offers, highest first.
export function getAuction(id: string) {
  return get<Auction & { bids: Bid[] }>(`/api/auctions/${encodeURIComponent(id)}`);
}

// The open auction of a product. Without auction, the page of the product is shown without it.
export async function findOpenAuction(productId: string) {
  try {
    const query = `productId=${encodeURIComponent(productId)}&pageSize=1`;
    const { auctions } = await get<{ auctions: Auction[] }>(`/api/auctions?${query}`);
    return auctions.find(({ status }) => status === 'OPEN');
  } catch (error) {
    console.warn('page shown without the auction:', error);
    return undefined;
  }
}

// Only for an admin.
export function getStats() {
  return get<Stats>('/api/admin/stats', '/admin');
}

// Every category of the shop, with its number of products.
export async function getCategories() {
  return (await get<ProductPage>('/api/products?pageSize=1')).categories;
}

// The categories with a logo. Some catalogues have no logo at all: then every category.
export function getHomeCategories(categories: Category[]) {
  const withLogo = categories.filter(({ logoUrl }) => logoUrl);
  return withLogo.length ? withLogo : categories;
}

export function getCollection(category: string, page: number) {
  const query = new URLSearchParams({ category, page: String(page), pageSize: String(PAGE_SIZE) });
  return get<Collection>(`/api/collection?${query}`, collectionUrl(category, page));
}

// The products of a category for sale that the user does not have.
export async function getMissing(category: string) {
  const address = missingUrl(category);
  const query = new URLSearchParams({ category, pageSize: '100' });
  const [products, owned] = await Promise.all([
    getAll<Product>(`/api/products?${query}`, address),
    getAll<OwnedProduct>(`/api/collection?${query}`, address),
  ]);
  if (products.length === 0) notFound();
  const ids = new Set(owned.map(({ productId }) => productId));
  return products.filter(({ id }) => !ids.has(id));
}

// Every page of a list of 100 products per page: 3 pages for the largest categories.
async function getAll<T>(path: string, page: string) {
  const load = (n: number) => get<{ products: T[]; total: number }>(`${path}&page=${n}`, page);
  const { products, total } = await load(1);
  for (let n = 2; n <= Math.ceil(total / 100); n++) products.push(...(await load(n)).products);
  return products;
}

// How many copies the visitor has. Without collection, the page is shown without them.
export async function findCopies(productId: string) {
  if (!(await getUser())) return undefined;
  try {
    const path = `/api/collection/${encodeURIComponent(productId)}`;
    return await get<{ bought: number; added: number }>(path);
  } catch (error) {
    console.warn('page shown without the collection:', error);
    return undefined;
  }
}

// The header and the page of the orders need the same list: ask for it once.
export const getOrders = cache((page: number) =>
  get<{ orders: Order[]; total: number }>(
    `/api/orders?page=${page}&pageSize=${PAGE_SIZE}`,
    '/orders',
  ),
);

// Undefined: the visitor is not logged in. If the login does not work, the shop stays open.
export const getUser = cache(async (): Promise<User | undefined> => {
  if (!(await cookies()).has('refresh_token')) return undefined;
  try {
    const response = await call('/api/auth/me');
    if (response.ok) return (await response.json()) as User;
    if (response.status !== 401) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    console.warn('page shown as logged out:', error);
  }
  return undefined;
});

// How many of each product are in the cart, by product id.
export const getCart = cache(async () => {
  type Cart = { items: { productId: string; quantity: number }[] };
  const { items } = await get<Cart>('/api/cart', '/cart');
  return new Map(items.map(({ productId, quantity }) => [productId, quantity]));
});

// For the pages that also work without a cart. Undefined: the visitor is not logged in, or cart does
// not answer. Not an empty cart: a click on "Ajouter" would replace the real quantity by 1.
export const findCart = cache(async () => {
  if (!(await getUser())) return undefined;
  try {
    return await getCart();
  } catch (error) {
    console.warn('page shown without the cart:', error);
    return undefined;
  }
});

// Called by the server that renders the pages, never by the browser. If a login is needed, the
// visitor then comes back to `page`.
async function get<T>(path: string, page = '/'): Promise<T> {
  const response = await call(path);
  // 400: the address was typed or cut by hand. 403: the page is not for this visitor.
  if ([400, 403, 404].includes(response.status)) notFound();
  if (response.status === 401) redirect(loginUrl(page));
  // Next.js logs the error and shows app/error.tsx.
  if (!response.ok) throw new Error(`GET ${path}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

async function call(path: string) {
  const url = `${process.env.GATEWAY_URL}${path}`;
  return fetch(url, {
    // The gateway finds the user in the cookies of the browser.
    headers: { cookie: (await cookies()).toString() },
    signal: AbortSignal.timeout(5_000),
  }).catch((cause) => {
    throw new Error(`GET ${url} failed`, { cause });
  });
}
