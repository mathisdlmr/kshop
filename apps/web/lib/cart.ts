import type { Product } from './api';
import { loginUrl } from './format';

const MAX_QUANTITY = 99; // the limit of SetItem and CreateOrder
export const MAX_ADDED = 999; // the limit of SetAddedQuantity

// Where a quantity is saved.
const PATHS = { cart: '/api/cart/items', collection: '/api/collection' };
export type Place = keyof typeof PATHS;

export interface CartLine {
  productId: string;
  quantity: number;
  product?: Product; // undefined: catalog does not know it any more
}

// How many can be in the cart. 0: it cannot be bought now.
export function maxQuantity(product?: Product) {
  if (product?.saleMode !== 'direct') return 0;
  return Math.min(product.available ?? 0, MAX_QUANTITY);
}

// A click on "−". Goes straight to what is left if the stock went down. A stock of 0 can also be
// unknown: then only one card leaves.
export function oneLess(quantity: number, max: number) {
  return max > 0 ? Math.min(quantity - 1, max) : quantity - 1;
}

// Why this line cannot be ordered, or ''. The cart does not reserve anything: the stock can go down.
export function getProblem({ product, quantity }: CartLine) {
  if (product?.saleMode !== 'direct') return 'N’est plus en vente';
  if (product.available === null) return 'Stock inconnu pour le moment';
  if (product.available === 0) return 'Épuisée';
  if (quantity > product.available) return `Plus que ${product.available} en stock`;
  return '';
}

// Runs in the browser. Returns the message to show, or '' if the quantity is saved.
export async function saveQuantity(place: Place, productId: string, quantity: number) {
  const response = await fetch(`${PATHS[place]}/${productId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ quantity }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
  if (response?.ok) return '';
  if (response?.status === 401) {
    // The session ended while the page was open.
    window.location.assign(loginUrl(window.location.pathname + window.location.search));
  }
  if (response?.status === 409) return 'Le panier est plein : 100 cartes différentes au plus.';
  // The quantity may have changed all the same: the page shows its real content again.
  return 'Pas de réponse. Vérifiez la quantité.';
}
