import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts', 'deploy/**/*.test.ts'],
    // Playwright owns tests/ — keep Vitest out of it.
    exclude: ['tests/**', 'node_modules/**'],
  },
});
