import { fileURLToPath } from 'node:url';
import { GrpcOptions, Transport } from '@nestjs/microservices';

// Every call fails after 2 seconds, without retry (docs/specs/01-architecture.md).
const TIMEOUT = { methodConfig: [{ name: [{}], timeout: { seconds: 2, nanos: 0 } }] };

// The same options for the server of a service and for its clients.
// Example: grpcOptions('catalog', 'localhost:50051')
export function grpcOptions(service: string, url: string) {
  const proto = `@kshop/contracts/proto/kshop/${service}/v1/${service}.proto`;
  return {
    transport: Transport.GRPC,
    options: {
      url,
      package: `kshop.${service}.v1`,
      protoPath: fileURLToPath(import.meta.resolve(proto)),
      // Needed to match the generated types, see docs/specs/01-architecture.md.
      loader: { longs: Number, defaults: true },
      // Client only.
      channelOptions: { 'grpc.service_config': JSON.stringify(TIMEOUT) },
      // Server only: on shutdown, let the current calls finish. The default cancels them.
      gracefulShutdown: true,
    },
  } satisfies GrpcOptions;
}
