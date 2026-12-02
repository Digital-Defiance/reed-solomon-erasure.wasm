import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    // Stress runs (RSE_STRESS=1) execute long synchronous loops; vitest 4 enforces the timeout on them.
    testTimeout: process.env.RSE_STRESS === '1' ? 600_000 : 5_000,
    environment: 'node',
    include: ['tests/**/*.spec.ts', 'tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.spec.ts', 'src/**/*.test.ts'],
    },
  },
});
