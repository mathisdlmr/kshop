// More and more visitors who look for a card, without an account. See README.md.
import { check, group } from 'k6';
import http from 'k6/http';
import { CARDS, pick, saveCards, SHOP } from './shop.js';

const RATE = Number(__ENV.RATE || 50); // visits per second at the end

export const options = {
  scenarios: {
    visits: {
      executor: 'ramping-arrival-rate', // new visitors do not wait for the others, up to 200 at once
      startRate: 1,
      timeUnit: '1s',
      preAllocatedVUs: 200,
      stages: [
        { target: RATE, duration: '20s' },
        { target: RATE, duration: '30s' },
      ],
    },
  },
  thresholds: {
    checks: ['rate>0.99'],
    dropped_iterations: ['count==0'], // k6 gave up: every virtual user was busy
    // Naming the pages here also makes k6 show their figures separately.
    'http_req_duration{name:home}': ['p(95)<1000'],
    'http_req_duration{name:search}': ['p(95)<1000'],
    'http_req_duration{name:card}': ['p(95)<1000'],
  },
};

export function setup() {
  return saveCards();
}

export default function (ids) {
  get('home', '/');
  get('search', `/cards?q=zorglubine+${Math.floor(Math.random() * CARDS)}`);
  get('card', `/products/${pick(ids)}`);
}

function get(name, path) {
  group(name, () => {
    const answer = http.get(SHOP + path, { tags: { name } });
    check(answer, { 'the page is there': ({ status }) => status === 200 });
  });
}
