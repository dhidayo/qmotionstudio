import { PROJECT_ID_PATTERN, type CloudProjectSummary } from '../../src/cloud/rules';
import type { D1Database } from '../env';
import { readCapped } from './routes';

/**
 * Starred designs in the account (D-219), for the library at `/designs`: a
 * star is a time on the design's own row (`cloud_project.starred_at`,
 * server/migrations/0930_library.sql), so it matches on every device and
 * goes with the design when it is deleted.
 *
 *   POST   /api/cloud/projects/:id/star     star one of your designs
 *   DELETE /api/cloud/projects/:id/star     take its star away
 *   POST   /api/cloud/stars                 star several at once: the stars this device kept while signed out
 *
 * Every query names the signed-in account's id first; an id from the
 * browser only ever narrows within it. The routes (server/cloud/routes.ts)
 * have already checked the session, the site's Origin, the id's form and
 * the account's allowance of requests before any of this runs.
 */

/** The most designs one carry may star: far more than anyone stars, and a small statement. */
export const MAX_CARRIED_STARS = 500;

/** What the routes pass: the account whose rows these are, its database and the time. */
export type LibraryCall = {
  readonly request: Request;
  readonly deps: { readonly db: D1Database; readonly now: number };
  readonly params: readonly string[];
  readonly space: string;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

const refuse = (status: number, code: string, message: string): Response => json({ code, message }, status);

/** When each of the account's starred designs was starred, by design id. */
export async function starsOf(db: D1Database, ownerId: string): Promise<Map<string, number>> {
  const { results } = await db
    .prepare('SELECT id, starred_at FROM cloud_project WHERE owner_id = ? AND starred_at IS NOT NULL')
    .bind(ownerId).all<{ id: string; starred_at: number }>();
  return new Map(results.map((row) => [row.id, row.starred_at]));
}

/** The account's list with each design's star: null when it has none. */
export async function withStars(db: D1Database, ownerId: string, list: readonly CloudProjectSummary[]): Promise<CloudProjectSummary[]> {
  const stars = await starsOf(db, ownerId);
  return list.map((project) => ({ ...project, starredAt: stars.get(project.id) ?? null }));
}

/** Stars one design, keeping the time of a star it already has. False when the account has no such design. */
export async function setStar(db: D1Database, ownerId: string, id: string, starred: boolean, now: number): Promise<boolean> {
  const result = starred
    ? await db.prepare('UPDATE cloud_project SET starred_at = COALESCE(starred_at, ?) WHERE owner_id = ? AND id = ?').bind(now, ownerId, id).run()
    : await db.prepare('UPDATE cloud_project SET starred_at = NULL WHERE owner_id = ? AND id = ?').bind(ownerId, id).run();
  return result.meta.changes === 1;
}

const starOrUnstar = (starred: boolean) => async (call: LibraryCall): Promise<Response> => {
  const [id = ''] = call.params;
  const found = await setStar(call.deps.db, call.space, id, starred, call.deps.now);
  if (!found) return refuse(404, 'NOT_FOUND', 'That is not in your account.');
  return json({ ok: true, starred });
};

export const starDesign = starOrUnstar(true);
export const unstarDesign = starOrUnstar(false);

/**
 * The stars this device kept while signed out, carried into the account
 * once its designs are there. Only the account's own designs are starred,
 * and a star already there keeps its time; ids the account does not have
 * are ignored, and the device keeps their stars until they arrive.
 */
export async function carryStars(call: LibraryCall): Promise<Response> {
  const bytes = await readCapped(call.request, 64 * 1024);
  if (bytes === null) return refuse(413, 'TOO_LARGE', 'Send fewer stars at once.');
  let body: unknown;
  try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { body = null; }
  const ids = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)['ids'] : undefined;
  if (!Array.isArray(ids) || ids.length > MAX_CARRIED_STARS || !ids.every((id): id is string => typeof id === 'string' && PROJECT_ID_PATTERN.test(id))) {
    return refuse(400, 'BAD_REQUEST', `Send the designs to star as a list of at most ${String(MAX_CARRIED_STARS)} ids.`);
  }
  let starred = 0;
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 90) {
    const chunk = unique.slice(i, i + 90);
    const marks = chunk.map(() => '?').join(', ');
    const result = await call.deps.db
      .prepare(`UPDATE cloud_project SET starred_at = ? WHERE owner_id = ? AND starred_at IS NULL AND id IN (${marks})`)
      .bind(call.deps.now, call.space, ...chunk).run();
    starred += result.meta.changes;
  }
  return json({ ok: true, starred });
}
