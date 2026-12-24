import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The same limits as in ../vitest.config.ts.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
