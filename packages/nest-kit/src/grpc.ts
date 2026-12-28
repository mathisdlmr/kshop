import { fileURLToPath } from 'node:url';
import { InterceptingCall, type Interceptor } from '@grpc/grpc-js';
import { ClientGrpcProxy, GrpcOptions, Transport } from '@nestjs/microservices';
import { env } from './env.js';
import { traceparent } from './tracing.js';

// Every call fails after 2 seconds, without retry (docs/specs/01-architecture.md).
const TIMEOUT = { methodConfig: [{ name: [{}], timeout: { seconds: 2, nanos: 0 } }] };

// The same options for the server of a service and for its clients.
// Example: grpcOptions('catalog', 'localhost:50051')
export function grpcOptions(service: string, url: string) {
  const proto = import.meta.resolve(`@kshop/contracts/proto/kshop/${service}/v1/${service}.proto`);
  return {
    transport: Transport.GRPC,
    options: {
      url,
      package: `kshop.${service}.v1`,
      protoPath: fileURLToPath(proto),
      // Needed to match the generated types, see docs/specs/01-architecture.md.
      loader: {
        longs: Number,
        defaults: true,
        // A contract can import another one, from contracts/proto.
        includeDirs: [fileURLToPath(new URL('../../../', proto))],
      },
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
      const { options } = grpcOptions(service, url);
      const channelOptions = { ...options.channelOptions, interceptors: [sendTraceparent] };
      return new ClientGrpcProxy({ ...options, channelOptions }).getService(serviceName);
    },
  };
}

// Adds the current trace to each call: the other service continues it.
const sendTraceparent: Interceptor = (options, nextCall) =>
  new InterceptingCall(nextCall(options), {
    start(metadata, listener, next) {
      const copy = metadata.clone(); // the original can be shared by several calls
      const parent = traceparent();
      if (parent) copy.set('traceparent', parent);
      next(copy, listener);
    },
  });
