import { fileURLToPath } from 'node:url';
import { ClientGrpcProxy, GrpcOptions, Transport } from '@nestjs/microservices';
import { env } from './env.js';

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
      channelOptions: {
        'grpc.service_config': JSON.stringify(TIMEOUT),
        // Try to reconnect at least every 5 seconds. By default the wait grows up to 2 minutes, and
        // calls would keep failing long after the other service is back.
        'grpc.max_reconnect_backoff_ms': 5_000,
      },
      // Server only: on shutdown, let the current calls finish. The default cancels them.
      gracefulShutdown: true,
    },
  } satisfies GrpcOptions;
}

// A provider for the client of another service. The address comes from <SERVICE>_GRPC_URL, for example CATALOG_GRPC_URL.
export function grpcClient(service: string, serviceName: string) {
  return {
    provide: serviceName,
    useFactory: () => {
      const url = env(`${service.toUpperCase()}_GRPC_URL`);
      return new ClientGrpcProxy(grpcOptions(service, url).options).getService(serviceName);
    },
  };
}
