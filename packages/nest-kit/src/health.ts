import { createServer } from 'node:http';
import { Logger } from '@nestjs/common';

// Serves /healthz on its own port. `check` throws when the service cannot work.
export function serveHealth(port: number, check: () => Promise<void> = async () => {}) {
  const logger = new Logger('health');
  createServer(async (request, response) => {
    if (request.url !== '/healthz') return response.writeHead(404).end();
    try {
      await check();
      response.writeHead(200).end('ok');
    } catch (error) {
      logger.warn(`health check failed: ${error}`);
      response.writeHead(503).end('unavailable');
    }
  }).listen(port);
}
