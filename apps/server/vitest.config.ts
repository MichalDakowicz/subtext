import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    conditions: ['@subtext/source'],
  },
  test: {
    name: 'server',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
