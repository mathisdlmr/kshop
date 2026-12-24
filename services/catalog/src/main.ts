import { grpcOptions, JsonLogger, serveHealth } from '@kshop/nest-kit';
import { NestFactory } from '@nestjs/core';
import { CatalogModule } from './catalog.module.js';
import { CatalogService } from './catalog.service.js';

// Same ports everywhere, see docs/specs/05-regles-de-code.md.
const GRPC_PORT = 50051;
const HEALTH_PORT = 9051;

const logger = new JsonLogger('catalog');
const app = await NestFactory.createMicroservice(CatalogModule, {
  ...grpcOptions('catalog', `0.0.0.0:${GRPC_PORT}`),
  logger,
});
// On SIGTERM: finish the current calls, then close the database connections.
// By default NestJS ends by sending itself SIGTERM, which Linux ignores for the first process of a
// container: it would wait to be killed. This option makes it exit instead.
app.enableShutdownHooks(undefined, { useProcessExit: true });
await app.listen();

serveHealth(HEALTH_PORT, () => app.get(CatalogService).checkDatabase());
logger.log(`gRPC on ${GRPC_PORT}, health on ${HEALTH_PORT}`);
