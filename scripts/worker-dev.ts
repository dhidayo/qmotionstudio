/**
 * The Worker and its local D1 together (D-187).
 *
 *   npm run dev:full        wrangler dev on :8787 (the account service), and
 *                           Vite on :5173 with /api passed through to it
 *   npm run worker:dev      wrangler dev alone, serving the last build in dist/
 *   tsx scripts/worker-dev.ts --build --fresh
 *                           what the accounts browser tests run: a new build,
 *                           an empty database, and wrangler dev on :8787
 *
 * The local database's migrations are applied first, every time, so a new
 * checkout needs nothing else. Secrets come from `.dev.vars`, or from
 * `.dev.vars.example` when there is none (every value in it is local only).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';

const args = new Set(process.argv.slice(2));
const withVite = args.has('--with-vite');
const build = args.has('--build');
const fresh = args.has('--fresh');
const port = process.env['WORKER_PORT'] ?? '8787';

const persist = fresh ? '.wrangler/e2e' : '.wrangler/state';
const envFile = existsSync('.dev.vars') ? '.dev.vars' : '.dev.vars.example';

function run(command: string, list: string[]): void {
  const result = spawnSync(command, list, { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (build) run('npx', ['vite', 'build']);
// wrangler needs the assets folder to exist; with Vite in front, an empty one will do.
if (!existsSync('dist')) mkdirSync('dist');
if (fresh) rmSync(persist, { recursive: true, force: true });

run('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--env', 'dev', '--persist-to', persist]);

const children: ChildProcess[] = [];
const stop = (): void => { for (const child of children) child.kill('SIGTERM'); };
process.on('SIGINT', () => { stop(); process.exit(130); });
process.on('SIGTERM', () => { stop(); process.exit(143); });

// The dev config's APP_URL names :8787; on another port, the Worker is told its own address.
const appUrl = port === '8787' ? [] : ['--var', `APP_URL:http://localhost:${port}`];

children.push(spawn('npx', [
  'wrangler', 'dev', '--env', 'dev', '--port', port, '--ip', '127.0.0.1',
  '--persist-to', persist, '--env-file', envFile, '--show-interactive-dev-session=false', ...appUrl,
], { stdio: 'inherit' }));

if (withVite) {
  children.push(spawn('npx', ['vite'], {
    stdio: 'inherit',
    env: { ...process.env, API_PROXY: `http://localhost:${port}` },
  }));
}

for (const child of children) {
  child.on('exit', (code) => { stop(); process.exit(code ?? 0); });
}
