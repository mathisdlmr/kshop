import type { InventoryServiceClient } from '@kshop/contracts/inventory';
import { of } from 'rxjs';
import { expect, test, vi } from 'vitest';
import { setFirstStock } from './stock.js';

test.each([
  ['a new product gets 5', [], [{ productId: 'p1', available: 5 }]],
  ['a sold out product stays at 0', [{ productId: 'p1', available: 0, reserved: 0 }], []],
])('%s', async (_, stocks, expected) => {
  const setStock = vi.fn(() => of({ stock: undefined }));
  const inventory: InventoryServiceClient = { getStock: () => of({ stocks }), setStock };
  await setFirstStock(inventory, 'p1');
  expect(setStock.mock.calls.flat()).toEqual(expected);
});
