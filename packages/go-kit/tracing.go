package kit

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"time"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	"go.opentelemetry.io/otel/sdk/trace"
	oteltrace "go.opentelemetry.io/otel/trace"
)

// The same thing as packages/nest-kit/src/tracing.ts, for the Go services (ADR 0013).
// A trace is made of spans: one for each call or message that a service handles. A span knows its
// parent thanks to a short text, the traceparent, which travels with calls and messages.

const exportTimeout = 2 * time.Second

// startTracing returns a function that sends the last spans, to call before the service stops.
func startTracing(ctx context.Context, service string) (stop func(), err error) {
	otel.SetTextMapPropagator(propagation.TraceContext{})
	otel.SetErrorHandler(otel.ErrorHandlerFunc(func(err error) {
		slog.Warn("tracing failed", "error", err)
	}))
	options := []trace.TracerProviderOption{
		trace.WithResource(resource.NewSchemaless(attribute.String("service.name", service))),
	}
	// Without an address, nothing is sent, but the logs still have a trace_id.
	if os.Getenv("OTEL_EXPORTER_OTLP_ENDPOINT") != "" {
		exporter, err := otlptracehttp.New(ctx, otlptracehttp.WithTimeout(exportTimeout))
		if err != nil {
			return nil, fmt.Errorf("start tracing: %w", err)
		}
		options = append(options, trace.WithBatcher(exporter))
	}
	provider := trace.NewTracerProvider(options...)
	otel.SetTracerProvider(provider)
	return func() {
		ctx, cancel := context.WithTimeout(context.Background(), exportTimeout)
		defer cancel()
		if err := provider.Shutdown(ctx); err != nil {
			slog.Warn("the last spans are lost", "error", err)
		}
	}, nil
}

// SetTraceAttribute adds a detail to the current span. Traces can be searched by it.
func SetTraceAttribute(ctx context.Context, name, value string) {
	oteltrace.SpanFromContext(ctx).SetAttributes(attribute.String(name, value))
}

// Log returns the logger to use inside a span: it adds the trace_id to every line.
func Log(ctx context.Context) *slog.Logger {
	span := oteltrace.SpanContextFromContext(ctx)
	if !span.IsValid() {
		return slog.Default()
	}
	return slog.With("trace_id", span.TraceID().String())
}

// traceparent describes the current span, to send it to another service. It is nil outside a span.
func traceparent(ctx context.Context) *string {
	carrier := propagation.MapCarrier{}
	otel.GetTextMapPropagator().Inject(ctx, carrier)
	if value, ok := carrier["traceparent"]; ok {
		return &value
	}
	return nil
}

// continueTrace starts a span in the trace of the service that sent this traceparent.
func continueTrace(ctx context.Context, name, parent string) (context.Context, oteltrace.Span) {
	ctx = otel.GetTextMapPropagator().Extract(ctx, propagation.MapCarrier{"traceparent": parent})
	return otel.Tracer("kshop").Start(ctx, name, oteltrace.WithSpanKind(oteltrace.SpanKindServer))
}

func markFailed(span oteltrace.Span, err error) {
	span.SetStatus(codes.Error, err.Error())
}
