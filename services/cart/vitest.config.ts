import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The first run downloads the Redis image.
  test: { hookTimeout: 120_000 },
});
