import { JsonLogger, serveHealth } from '@kshop/nest-kit';
import { NestFactory } from '@nestjs/core';
import { GatewayModule } from './gateway.module.js';

// Same ports everywhere, see docs/specs/05-regles-de-code.md.
const HTTP_PORT = 4001;
const HEALTH_PORT = 9040;

const logger = new JsonLogger('gateway');
const app = await NestFactory.create(GatewayModule, { logger });
// On SIGTERM: finish the current requests, then stop.
// By default NestJS ends by sending itself SIGTERM, which Linux ignores for the first process of a
// container: it would wait to be killed. This option makes it exit instead.
app.enableShutdownHooks(undefined, { useProcessExit: true });
await app.listen(HTTP_PORT);

// The gateway stays healthy when a service is down: its other routes still work.
serveHealth(HEALTH_PORT);
logger.log(`HTTP on ${HTTP_PORT}, health on ${HEALTH_PORT}`);
