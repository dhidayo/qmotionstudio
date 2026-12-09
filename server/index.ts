import { waitUntil } from 'cloudflare:workers';
import { handleApi, runScheduled } from './app';
import type { Env } from './env';

/**
 * The Cloudflare Worker (D-187): the app's files, and its account API.
 *
 * Cloudflare runs this only for `/api/*` (wrangler.jsonc `run_worker_first`).
 * Every other address is the built app in `dist/`, served by the asset layer
 * with the headers the build wrote into `_headers` (deploy/headers.ts), and
 * any address that is not a file is the page itself (`single-page-application`).
 * The last line is for anything that does reach here regardless.
 *
 * Once a day a Cron Trigger (wrangler.jsonc `triggers`, free on every plan)
 * runs the plans' daily job (D-188, D-189): today's exchange rates, the
 * trial's day-5 email, ended trials, and lapsed trials' files.
 */

/** Set by wrangler.jsonc `define`: true only in the `dev` environment's build. */
declare const __DEV_TOOLS__: boolean;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return handleApi(request, env, { dev: __DEV_TOOLS__, waitUntil });
    }
    return env.ASSETS.fetch(request);
  },

  scheduled(_controller: unknown, env: Env, ctx: { waitUntil: (promise: Promise<unknown>) => void }): void {
    ctx.waitUntil(runScheduled(env, { dev: __DEV_TOOLS__, waitUntil }).catch((error: unknown) => {
      console.error('Daily plan jobs failed', error instanceof Error ? error.message : error);
    }));
  },
};
