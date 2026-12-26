import { JsonLogger, serveHealth } from '@kshop/nest-kit';
import { NestFactory } from '@nestjs/core';
import { NotificationModule } from './notification.module.js';
import { NotificationService } from './notification.service.js';

// Same ports everywhere, see docs/specs/05-regles-de-code.md.
const HEALTH_PORT = 9060;

const logger = new JsonLogger('notification');
// No gRPC here: the service only receives messages from RabbitMQ.
const app = await NestFactory.createApplicationContext(NotificationModule, { logger });
// On SIGTERM: finish the current message, then close the database connections. The option is
// explained in services/catalog/src/main.ts.
app.enableShutdownHooks(undefined, { useProcessExit: true });

serveHealth(HEALTH_PORT, () => app.get(NotificationService).checkDatabase());
logger.log(`health on ${HEALTH_PORT}`);
