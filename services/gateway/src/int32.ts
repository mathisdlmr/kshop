// Quantities are int32 in the contracts. gRPC would silently cut a bigger number: 4294967297 becomes 1.
export function isInt32(value: unknown): value is number {
  return Number.isInteger(value) && Math.abs(value as number) < 2 ** 31;
}
