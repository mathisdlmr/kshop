import { status } from '@grpc/grpc-js';
import { Logger } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';

const logger = new Logger('grpc');
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// The error to throw to refuse a gRPC call. NestJS logs unexpected errors by itself, but not these.
export function refuse(code: status, message: string) {
  logger.warn(`call refused, ${status[code]}: ${message}`);
  return new RpcException({ code, message });
}

export function invalid(message: string) {
  return refuse(status.INVALID_ARGUMENT, message);
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

// To call before a query: PostgreSQL rejects a malformed uuid with an internal error.
export function checkIds(ids: string[]) {
  const bad = ids.find((id) => !isUuid(id));
  if (bad !== undefined) throw invalid(`"${bad}" is not an id`);
}
