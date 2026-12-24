import { createServer } from 'node:http';
import { Logger } from '@nestjs/common';
import { collectDefaultMetrics, register } from 'prom-client';

// Serves /healthz and /metrics on their own port. `check` throws when the service cannot work.
export function serveHealth(port: number, check: () => Promise<void> = async () => {}) {
  const logger = new Logger('health');
  collectDefaultMetrics(); // memory, CPU, delays of Node.js
  return createServer(async (request, response) => {
    try {
      if (request.url === '/metrics') {
        const metrics = await register.metrics();
        response.writeHead(200, { 'Content-Type': register.contentType }).end(metrics);
      } else if (request.url === '/healthz') {
        await check();
        response.writeHead(200).end('ok');
      } else {
        response.writeHead(404).end();
      }
    } catch (error) {
      logger.warn(`${request.url} failed: ${error}`);
      response.writeHead(503).end('unavailable');
    }
  }).listen(port);
}
