import { grpcOptions, JsonLogger, serveHealth } from '@kshop/nest-kit';
import { NestFactory } from '@nestjs/core';
import { CartModule } from './cart.module.js';
import { CartService } from './cart.service.js';

// Same ports everywhere, see docs/specs/05-regles-de-code.md.
const GRPC_PORT = 50055;
const HEALTH_PORT = 9055;

const logger = new JsonLogger('cart');
const app = await NestFactory.createMicroservice(CartModule, {
  ...grpcOptions('cart', `0.0.0.0:${GRPC_PORT}`),
  logger,
});
// On SIGTERM: finish the current calls, then close the connection to Redis.
// By default NestJS ends by sending itself SIGTERM, which Linux ignores for the first process of a
// container: it would wait to be killed. This option makes it exit instead.
app.enableShutdownHooks(undefined, { useProcessExit: true });
await app.listen();

serveHealth(HEALTH_PORT, () => app.get(CartService).checkRedis());
logger.log(`gRPC on ${GRPC_PORT}, health on ${HEALTH_PORT}`);
