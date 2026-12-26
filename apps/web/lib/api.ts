import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';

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

export interface ProductPage {
  products: Product[];
  total: number;
  categories: { name: string; productCount: number }[];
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

export interface User {
  email: string;
}

export const PAGE_SIZE = 24;

export function getProducts(category: string, page: number) {
  const query = new URLSearchParams({ category, page: String(page), pageSize: String(PAGE_SIZE) });
  return get<ProductPage>(`/api/products?${query}`);
}

export function getProduct(id: string) {
  return get<Product>(`/api/products/${encodeURIComponent(id)}`);
}

// The header and the page of the orders need the same list: ask for it once.
export const getOrders = cache((page: number) =>
  get<{ orders: Order[]; total: number }>(`/api/orders?page=${page}&pageSize=${PAGE_SIZE}`),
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

// Where to log in, then come back to this page.
export function loginUrl(page: string) {
  return `/api/auth/login?to=${encodeURIComponent(page)}`;
}

// Called by the server that renders the pages, never by the browser.
async function get<T>(path: string): Promise<T> {
  const response = await call(path);
  // 400: the address was typed or cut by hand, there is no such page either.
  if (response.status === 404 || response.status === 400) notFound();
  // Only the orders need a login.
  if (response.status === 401) redirect(loginUrl('/orders'));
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
