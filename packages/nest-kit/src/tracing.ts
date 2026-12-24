import type { Metadata } from '@grpc/grpc-js';
import {
  type CallHandler,
  type DynamicModule,
  type ExecutionContext,
  Logger,
  type MiddlewareConsumer,
  Module,
  type NestInterceptor,
  type NestModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import {
  context,
  propagation,
  ROOT_CONTEXT,
  type Span,
  SpanKind,
  SpanStatusCode,
  trace,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { setGlobalErrorHandler, W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { finalize, type Observable, tap } from 'rxjs';

// The same thing as packages/go-kit/tracing.go, for the NestJS services (ADR 0013).
// A trace is made of spans: one for each request, call or message that a service handles. A span
// knows its parent thanks to a short text, the traceparent, which travels with calls and messages.

const EXPORT_TIMEOUT_MS = 2_000;
const logger = new Logger('tracing');
const tracer = trace.getTracer('kshop');

// The traceparent of the current span, to send to another service. Undefined outside a span.
export function traceparent() {
  const carrier: { traceparent?: string } = {};
  propagation.inject(context.active(), carrier);
  return carrier.traceparent;
}

// Adds a detail to the current span. Traces can be searched by it.
export function setTraceAttribute(name: string, value: string) {
  trace.getActiveSpan()?.setAttribute(name, value);
}

// Runs `run` in a new span, which continues the trace of the service that sent this traceparent.
export function continueTrace<T>(name: string, parent: string | undefined, run: (span: Span) => T) {
  const parentContext = propagation.extract(ROOT_CONTEXT, { traceparent: parent });
  return tracer.startActiveSpan(name, { kind: SpanKind.SERVER }, parentContext, run);
}

export function markFailed(span: Span, error: unknown) {
  span.setStatus({ code: SpanStatusCode.ERROR, message: `${error}` });
}

// To import in the module of each service: a span for each HTTP request and each gRPC call.
export function tracing(service: string): DynamicModule {
  return {
    module: TracingModule,
    providers: [
      { provide: TracerProvider, useFactory: () => startTracing(service) },
      { provide: APP_INTERCEPTOR, useClass: CallInterceptor },
    ],
  };
}

export function startTracing(service: string) {
  setGlobalErrorHandler((error) => {
    const reason = error instanceof Error ? error.message : error;
    // Outside any span: otherwise the line has the trace_id of an order that has no problem.
    context.with(ROOT_CONTEXT, () => logger.warn(`tracing failed: ${reason}`));
  });
  // Remembers the current span through every await.
  context.setGlobalContextManager(new AsyncLocalStorageContextManager());
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  // Without an address, nothing is sent, but the logs still have a trace_id.
  const exporter =
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT &&
    new OTLPTraceExporter({ timeoutMillis: EXPORT_TIMEOUT_MS });
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ 'service.name': service }),
    spanProcessors: exporter ? [new BatchSpanProcessor({ exporter })] : [],
  });
  trace.setGlobalTracerProvider(provider);
  return provider;
}

@Module({})
class TracingModule implements NestModule, OnApplicationShutdown {
  constructor(private readonly provider: TracerProvider) {}

  // Only called for an HTTP application.
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(traceRequest).forRoutes('{*path}');
  }

  // Sends the last spans. A failure must not stop the other modules from closing.
  async onApplicationShutdown() {
    await this.provider
      .shutdown()
      .catch((error) => logger.warn(`the last spans are lost: ${error}`));
  }
}

// A middleware and not an interceptor: the errors logged by a filter are in the span too.
function traceRequest(
  request: IncomingMessage & { route?: { path: string } },
  response: ServerResponse,
  next: () => void,
) {
  continueTrace(`${request.method}`, undefined, (span) => {
    response.on('close', () => {
      // The route, such as /api/orders/:id, is only known at the end.
      if (request.route) span.updateName(`${request.method} ${request.route.path}`);
      span.setAttribute('http.response.status_code', response.statusCode);
      if (response.statusCode >= 500) markFailed(span, response.statusCode);
      span.end();
    });
    next();
  });
}

class CallInterceptor implements NestInterceptor {
  intercept(host: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (host.getType() !== 'rpc') return next.handle();
    const metadata = host.switchToRpc().getContext<Metadata>();
    const parent = metadata.get('traceparent')[0]?.toString();
    return continueTrace(`${host.getClass().name}.${host.getHandler().name}`, parent, (span) =>
      next.handle().pipe(
        tap({ error: (error) => markFailed(span, error) }),
        finalize(() => span.end()),
      ),
    );
  }
}
