import { defineConfig } from 'vitest/config';

/**
 * Tests of the built Windows package (`npm run test:lan-package`, after
 * `npm run package:lan`). They are apart from `npm test` because they need the ZIP.
 */
export default defineConfig({
  test: {
    include: ['tests/package/**/*.package.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
