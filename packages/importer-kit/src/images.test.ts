import { afterEach, expect, test, vi } from 'vitest';
import { download } from './images.js';

const WEBP = { headers: { 'content-type': 'image/webp' } };
const webp = (body: string) => new Response(body, WEBP);
afterEach(() => vi.unstubAllGlobals());

test.each<[string, Response, RegExp]>([
  ['an empty file', webp(''), /not an image/],
  ['a web page', new Response('<html>'), /not an image/],
  ['a server error', new Response('', { status: 500 }), /HTTP 500/],
])('%s is not saved as an image', async (_name, response, message) => {
  vi.stubGlobal('fetch', async () => response);
  await expect(download('x')).rejects.toThrow(message);
});

test('downloads an image, or nothing if it does not exist', async () => {
  vi.stubGlobal('fetch', async () => webp('abc'));
  expect(await download('x')).toHaveLength(3);
  // Some sites answer 404 with the type of an image.
  vi.stubGlobal('fetch', async () => new Response('x', { ...WEBP, status: 404 }));
  expect(await download('x')).toBeUndefined();
});
