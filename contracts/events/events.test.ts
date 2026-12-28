import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const files = readdirSync(import.meta.dirname).filter((file) => file.endsWith('.json'));

// The envelope of docs/specs/02-messages.md: nothing missing, nothing more.
test.each(files)('%s has the common envelope', (file) => {
  const message = JSON.parse(readFileSync(`${import.meta.dirname}/${file}`, 'utf8'));
  expect(message).toStrictEqual({
    id: expect.stringMatching(UUID),
    type: file.replace('.json', ''),
    version: 1,
    occurred_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/),
    data: expect.any(Object),
  });
  // What the message is about. A notification keeps it with what the email shows.
  const { order_id, product_id } = message.data.params ?? message.data;
  expect(order_id ?? product_id).toMatch(UUID);
});

test('every message has its own id', () => {
  const ids = files.map((f) => JSON.parse(readFileSync(`${import.meta.dirname}/${f}`, 'utf8')).id);
  expect(new Set(ids).size).toBe(files.length);
});
