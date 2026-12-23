import { createServer } from 'node:http';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { CatalogModule, grpcOptions } from './catalog.module.js';
import { CatalogService } from './catalog.service.js';

// Same ports everywhere, see docs/specs/05-regles-de-code.md.
const GRPC_PORT = 50051;
const HEALTH_PORT = 9051;

const logger = new ConsoleLogger('catalog', { json: true });
const app = await NestFactory.createMicroservice(CatalogModule, {
  ...grpcOptions(`0.0.0.0:${GRPC_PORT}`),
  logger,
});
// On SIGTERM: finish the current calls, then close the database connections.
app.enableShutdownHooks();
await app.listen();

const catalog = app.get(CatalogService);
createServer(async (request, response) => {
  if (request.url !== '/healthz') return response.writeHead(404).end();
  try {
    await catalog.checkDatabase();
    response.writeHead(200).end('ok');
  } catch (error) {
    logger.warn(`health check failed: ${error}`);
    response.writeHead(503).end('database unavailable');
  }
}).listen(HEALTH_PORT);

logger.log(`gRPC on ${GRPC_PORT}, health on ${HEALTH_PORT}`);
