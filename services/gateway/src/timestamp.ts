// The dates of the contracts, as in the answers of the gateway: 2026-12-24T10:00:00.250Z.
export function toDate({ seconds, nanos }: { seconds: number; nanos: number }) {
  return new Date(seconds * 1000 + nanos / 1_000_000).toISOString();
}
