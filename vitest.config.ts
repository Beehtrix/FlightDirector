import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolve workspace packages to their TypeScript source so tests do not need a prior build.
  resolve: { conditions: ['@fd/source'] },
  ssr: { resolve: { conditions: ['@fd/source'] } },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.{ts,tsx}'],
  },
});
