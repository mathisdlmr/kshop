// What the two load tests share: made-up cards, and the login.
import { fail } from 'k6';
import { Client, StatusOK } from 'k6/net/grpc';
import http from 'k6/http';

export const SHOP = 'http://localhost:4000';
export const CARDS = 200;

const catalog = new Client();
catalog.load(['/contracts'], 'kshop/catalog/v1/catalog.proto');
const inventory = new Client();
inventory.load(['/contracts'], 'kshop/inventory/v1/inventory.proto');

// Writes the cards directly to the services, as an importer does. Returns their ids.
export function saveCards() {
  catalog.connect('localhost:50051', { plaintext: true });
  inventory.connect('localhost:50053', { plaintext: true });
  const ids = [];
  for (let i = 0; i < CARDS; i++) {
    const { product } = invoke(catalog, 'kshop.catalog.v1.CatalogService/UpsertProduct', {
      sku: `load-${i}`,
      name: `Zorglubine ${i}`,
      priceCents: 100 + i,
      imageUrl: '/api/images/none.webp',
      category: `Load ${i % 10}`,
      attributesJson: '{"rarity":"Rare"}',
    });
    invoke(inventory, 'kshop.inventory.v1.InventoryService/SetStock', {
      productId: product.id,
      available: 1_000_000,
    });
    ids.push(product.id);
  }
  catalog.close();
  inventory.close();
  return ids;
}

function invoke(client, method, request) {
  const { status, message, error } = client.invoke(method, request);
  if (status !== StatusOK) fail(`${method}: ${JSON.stringify(error)}`);
  return message;
}

// Fills the form of Keycloak and returns the cookies of the session, valid for 5 minutes.
export function login() {
  const page = http.get(`${SHOP}/api/auth/login`); // k6 follows the redirections
  const fields = { username: 'customer@example.com', password: 'customer' };
  page.submitForm({ formSelector: '#kc-form-login', fields });
  const cookies = http.cookieJar().cookiesForURL(SHOP);
  if (!cookies.access_token) fail('Keycloak refused the login');
  return Object.entries(cookies)
    .map(([name, values]) => `${name}=${values[0]}`)
    .join('; ');
}

export function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}
