import { waitUntil } from 'cloudflare:workers';
import { handleApi } from './app';
import type { Env } from './env';

/**
 * The Cloudflare Worker (D-187): the app's files, and its account API.
 *
 * Cloudflare runs this only for `/api/*` (wrangler.jsonc `run_worker_first`).
 * Every other address is the built app in `dist/`, served by the asset layer
 * with the headers the build wrote into `_headers` (deploy/headers.ts), and
 * any address that is not a file is the page itself (`single-page-application`).
 * The last line is for anything that does reach here regardless.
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
};
