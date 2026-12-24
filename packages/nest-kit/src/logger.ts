import { ConsoleLogger } from '@nestjs/common';
import { trace } from '@opentelemetry/api';

// The JSON logs of NestJS, with the name of the service and the current trace on every line.
// To add fields to a line:
// logger.log('order created', { order_id }).
export class JsonLogger extends ConsoleLogger {
  constructor(private readonly service: string) {
    super({ json: true, flattenParams: true });
  }

  protected override getJsonLogObject(
    ...args: Parameters<ConsoleLogger['getJsonLogObject']>
  ): ReturnType<ConsoleLogger['getJsonLogObject']> {
    const trace_id = trace.getActiveSpan()?.spanContext().traceId; // left out if undefined
    return { service: this.service, trace_id, ...super.getJsonLogObject(...args) };
  }
}
