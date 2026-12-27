import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The first run downloads the PostgreSQL image.
  test: { hookTimeout: 120_000 },
});
