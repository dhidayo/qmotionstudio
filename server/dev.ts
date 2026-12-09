import type { Env } from './env';
import { parseOpenErApi, storeRates } from './plans/rates';

/**
 * The development mailbox (D-187): the sign-in emails the local Worker would
 * have sent, to read the code from.
 *
 * Impossible to turn on in production, in three ways: these routes are only
 * reached when the build flag is true (server/app.ts), which only the `dev`
 * environment's build sets (wrangler.jsonc `define`), so a production build
 * does not contain a path to them; the production Worker sends through Resend
 * and never writes the mailbox table; and they answer only on a loopback
 * address.
 */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

type MailRow = { id: string; at: number; recipient: string; subject: string; text: string; html: string };

export async function devRoutes(request: Request, env: Env, url: URL): Promise<Response> {
  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  if (!LOOPBACK.has(url.hostname)) return json({ code: 'NOT_FOUND' }, 404);

  const to = url.searchParams.get('to')?.trim().toLowerCase() ?? '';
  if (request.method === 'GET' && url.pathname === '/api/dev/mailbox') {
    const rows = await env.DB
      .prepare('SELECT id, at, recipient, subject, text FROM dev_mailbox WHERE (?1 = \'\' OR recipient = ?1) ORDER BY at DESC LIMIT 20')
      .bind(to)
      .all<Omit<MailRow, 'html'>>();
    return json({
      messages: rows.results.map((row) => ({ ...row, code: /\b(\d{6})\b/.exec(row.subject)?.[1] ?? null })),
    });
  }
  if (request.method === 'GET' && url.pathname === '/api/dev/mailbox/latest.html') {
    const row = await env.DB
      .prepare('SELECT html FROM dev_mailbox WHERE (?1 = \'\' OR recipient = ?1) ORDER BY at DESC LIMIT 1')
      .bind(to)
      .first<{ html: string }>();
    if (row === null) return json({ code: 'NOT_FOUND' }, 404);
    return new Response(row.html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      },
    });
  }
  if (request.method === 'POST' && url.pathname === '/api/dev/rates') {
    // The network's stand-in (D-189): the browser tests post the recorded answer from
    // tests/fixtures/open-er-api-usd.json, kept as today's rates, so nothing reaches the provider.
    const rates = parseOpenErApi(await request.json() as unknown, Date.now());
    if (rates === null) return json({ code: 'BAD_REQUEST', message: 'That is not the provider’s answer.' }, 400);
    await storeRates(env.DB, rates, Date.now());
    return json({ ok: true, currencies: Object.keys(rates.rates).length });
  }
  if (request.method === 'POST' && url.pathname === '/api/dev/age-session') {
    // A sign-in from long ago (D-189), so the browser tests can see the admin console ask
    // to confirm it is you without waiting ten minutes. Only the caller's own session.
    const cookie = request.headers.get('Cookie') ?? '';
    const value = /(?:^|;\s*)qms\.session_token=([^;]+)/.exec(cookie)?.[1];
    const token = value === undefined ? '' : decodeURIComponent(value).split('.')[0] ?? '';
    if (token === '') return json({ code: 'UNAUTHORIZED' }, 401);
    const minutes = Math.min(Math.max(Number(url.searchParams.get('minutes') ?? '11') || 11, 1), 60 * 24);
    const created = new Date(Date.now() - minutes * 60_000).toISOString();
    const result = await env.DB.prepare('UPDATE session SET createdAt = ? WHERE token = ?').bind(created, token).run();
    return json({ ok: result.meta.changes === 1 });
  }
  return json({ code: 'NOT_FOUND' }, 404);
}
