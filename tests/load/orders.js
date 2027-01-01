// Many orders at once. The shop accepts them at once, then works on them: see README.md.
import { check } from 'k6';
import http from 'k6/http';
import { login, pick, saveCards, SHOP } from './shop.js';

const RATE = Number(__ENV.RATE || 20); // orders per second
const PAYMENT = __ENV.PAYMENT || 'test_success';

export const options = {
  scenarios: {
    orders: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: '30s',
      preAllocatedVUs: 50,
    },
  },
  thresholds: {
    checks: ['rate>0.99'],
    dropped_iterations: ['count==0'], // k6 gave up: every virtual user was busy
    'http_req_duration{name:checkout}': ['p(95)<1000'],
  },
};

export function setup() {
  return { ids: saveCards(), cookie: login() };
}

export default function ({ ids, cookie }) {
  const order = { lines: [{ productId: pick(ids), quantity: 1 }], paymentMethod: PAYMENT };
  const answer = http.post(`${SHOP}/api/checkout`, JSON.stringify(order), {
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': crypto.randomUUID(),
      Cookie: cookie,
    },
    tags: { name: 'checkout' },
  });
  check(answer, { 'the order is accepted': ({ status }) => status === 201 });
}
