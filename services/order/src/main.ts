import { grpcOptions, JsonLogger, serveHealth } from '@kshop/nest-kit';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from './generated/prisma/client.js';
import { measurePendingOrders } from './metrics.js';
import { OrderModule } from './order.module.js';
import { OrderService } from './order.service.js';

// Same ports everywhere, see docs/specs/05-regles-de-code.md.
const GRPC_PORT = 50052;
const HEALTH_PORT = 9052;

const logger = new JsonLogger('order');
const app = await NestFactory.createMicroservice(OrderModule, {
  ...grpcOptions('order', `0.0.0.0:${GRPC_PORT}`),
  logger,
});
// On SIGTERM: finish the current calls, then close the database connections. The option is explained
// in services/catalog/src/main.ts.
app.enableShutdownHooks(undefined, { useProcessExit: true });
await app.listen();

measurePendingOrders(app.get(PrismaClient));
serveHealth(HEALTH_PORT, () => app.get(OrderService).checkDatabase());
logger.log(`gRPC on ${GRPC_PORT}, health on ${HEALTH_PORT}`);
