import { status } from '@grpc/grpc-js';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';

// The table of docs/specs/01-architecture.md. Any other code is a 500.
const HTTP_STATUS: Partial<Record<status, number>> = {
  [status.INVALID_ARGUMENT]: 400,
  [status.UNAUTHENTICATED]: 401,
  [status.PERMISSION_DENIED]: 403,
  [status.NOT_FOUND]: 404,
  [status.ALREADY_EXISTS]: 409,
  [status.FAILED_PRECONDITION]: 409,
  [status.UNAVAILABLE]: 503,
  [status.DEADLINE_EXCEEDED]: 503,
};

// Turns every error into { error: { code, message } }.
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('http');

  catch(error: unknown, host: ArgumentsHost) {
    const request = host.switchToHttp().getRequest();
    const response = host.switchToHttp().getResponse();

    const { http, code, message } = describe(error);
    const key = request.headers['idempotency-key'];
    // The address of the login callback contains a code: not in the logs.
    const url = request.path.startsWith('/api/auth/') ? request.path : request.url;
    const target = `${request.method} ${url}${key ? ` (key ${key})` : ''}`;
    const line = `${target} ${http} ${code}: ${error}`;
    if (http < 500) this.logger.warn(line);
    else this.logger.error(line, error instanceof Error ? error.stack : undefined);

    // The details of a failure on our side stay in the logs.
    const publicMessage = http < 500 ? message : 'The service is unavailable, try again later.';
    response.status(http).json({ error: { code, message: publicMessage } });
  }
}

function describe(error: unknown) {
  // Raised by NestJS itself, for example for an unknown route.
  if (error instanceof HttpException) {
    const http = error.getStatus();
    const code = Object.keys(HTTP_STATUS).find(
      (key) => HTTP_STATUS[Number(key) as status] === http,
    );
    return { http, code: code ? status[Number(code)] : 'INTERNAL', message: error.message };
  }
  // Raised by a gRPC call.
  const { code, details } = error as { code?: status; details?: string };
  const http = code === undefined ? undefined : HTTP_STATUS[code];
  return http
    ? { http, code: status[code!], message: details ?? '' }
    : { http: 500, code: 'INTERNAL', message: '' };
}
