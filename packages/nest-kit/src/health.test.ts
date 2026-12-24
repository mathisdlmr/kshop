import type { AddressInfo } from 'node:net';
import { Gauge } from 'prom-client';
import { expect, test } from 'vitest';
import { serveHealth } from './health.js';

test('serves the health and the metrics, and survives a metric that fails', async () => {
  const server = serveHealth(0);
  const { port } = server.address() as AddressInfo;
  const get = async (path: string) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`);
    return { status: response.status, text: await response.text() };
  };
  expect(await get('/healthz')).toEqual({ status: 200, text: 'ok' });
  expect((await get('/metrics')).text).toContain('process_cpu_seconds_total');

  new Gauge({
    name: 'broken',
    help: 'like a database that does not answer',
    collect: () => Promise.reject(new Error('no database')),
  });
  expect((await get('/metrics')).status).toBe(503);
  expect((await get('/healthz')).status).toBe(200);
  server.close();
});
