import { notFound } from 'next/navigation';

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
}

export interface ProductPage {
  products: Product[];
  total: number;
  categories: { name: string; productCount: number }[];
}

export const PAGE_SIZE = 24;

export function getProducts(category: string, page: number) {
  const query = new URLSearchParams({ category, page: String(page), pageSize: String(PAGE_SIZE) });
  return get<ProductPage>(`/api/products?${query}`);
}

export function getProduct(id: string) {
  return get<Product>(`/api/products/${encodeURIComponent(id)}`);
}

// Called by the server that renders the pages, never by the browser.
async function get<T>(path: string): Promise<T> {
  const url = `${process.env.GATEWAY_URL}${path}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(5_000) }).catch((cause) => {
    throw new Error(`GET ${url} failed`, { cause });
  });
  // 400: the address was typed or cut by hand, there is no such page either.
  if (response.status === 404 || response.status === 400) notFound();
  // Next.js logs the error and shows app/error.tsx.
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}
