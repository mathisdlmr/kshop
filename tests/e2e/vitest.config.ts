import { defineConfig } from 'vitest/config';

export default defineConfig({
  // An order goes through four services and RabbitMQ.
  test: { hookTimeout: 30_000, testTimeout: 90_000 },
});
