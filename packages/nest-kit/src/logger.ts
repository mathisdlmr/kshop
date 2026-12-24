import { ConsoleLogger } from '@nestjs/common';

// The JSON logs of NestJS, with the name of the service on every line. To add fields to a line:
// logger.log('order created', { order_id }).
export class JsonLogger extends ConsoleLogger {
  constructor(private readonly service: string) {
    super({ json: true, flattenParams: true });
  }

  protected override getJsonLogObject(
    ...args: Parameters<ConsoleLogger['getJsonLogObject']>
  ): ReturnType<ConsoleLogger['getJsonLogObject']> {
    return { service: this.service, ...super.getJsonLogObject(...args) };
  }
}
