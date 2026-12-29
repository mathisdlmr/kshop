import { grpcOptions, JsonLogger, serveHealth } from '@kshop/nest-kit';
import { NestFactory } from '@nestjs/core';
import { AuctionModule } from './auction.module.js';
import { AuctionService } from './auction.service.js';

// Same ports everywhere, see docs/specs/05-regles-de-code.md.
const GRPC_PORT = 50059;
const HEALTH_PORT = 9059;

const logger = new JsonLogger('auction');
const app = await NestFactory.createMicroservice(AuctionModule, {
  ...grpcOptions('auction', `0.0.0.0:${GRPC_PORT}`),
  logger,
});
// On SIGTERM: finish the current calls, then close the database connections. The option is explained
// in services/catalog/src/main.ts.
app.enableShutdownHooks(undefined, { useProcessExit: true });
await app.listen();

serveHealth(HEALTH_PORT, () => app.get(AuctionService).checkDatabase());
logger.log(`gRPC on ${GRPC_PORT}, health on ${HEALTH_PORT}`);
