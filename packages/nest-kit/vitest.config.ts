import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The first run downloads the RabbitMQ image.
  test: { hookTimeout: 120_000, testTimeout: 30_000 },
});
