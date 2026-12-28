import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    conditions: ['@subtext/source'],
  },
  ssr: {
    noExternal: ['@subtext/shared'],
    resolve: {
      conditions: ['@subtext/source'],
      externalConditions: ['@subtext/source'],
    },
  },
  test: {
    name: 'server',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
