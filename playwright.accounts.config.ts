import { defineConfig, devices } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from './tests/support/storage';

/*
 * Accounts against the real thing (D-187): the built app served by the
 * Worker under `wrangler dev`, with Better Auth on a local D1 that starts
 * empty each run. The dev mailbox stands in for email, and Cloudflare's
 * Turnstile test keys for the check.
 *
 * One worker: the tests share a database and the per-address and per-visitor
 * limits, so they would trip over each other in parallel. Each test signs in
 * as its own address and its own visitor (`x-dev-client-ip`, which only the
 * dev build reads), so the order does not matter.
 *
 * `npm run e2e:accounts`. Port 8787, which the dev config's APP_URL names, or
 * ACCOUNTS_PORT when another Worker holds it (worker-dev.ts then sets APP_URL).
 */
const PORT = process.env['ACCOUNTS_PORT'] ?? '8787';
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './tests/accounts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  reporter: 'list',
  timeout: 60_000,
  use: {
    baseURL: BASE_URL,
    storageState: seededState(SIGNED_OUT_STORAGE, BASE_URL),
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'accounts', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    command: 'npx tsx scripts/worker-dev.ts --build --fresh',
    env: { WORKER_PORT: PORT },
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: !process.env['CI'] && process.env['ACCOUNTS_FRESH'] !== '1',
    timeout: 300_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
