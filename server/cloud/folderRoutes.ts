import { FOLDERS_API } from '../../src/library/folderRules';
import { recordAudit } from '../audit';
import type { AppConfig } from '../config';
import type { D1Database } from '../env';
import { API_LIMITS, takeApiAllowance, type ApiLimit } from '../rateLimit';
import { createFolder, deleteFolder, fileDesign, listFolders, renameFolder, type FolderRefusal } from './folders';
import { readCapped } from './routes';

/**
 * Folders' API (D-224). Every route needs a signed-in session; every change
 * must come from the site itself (its Origin), as JSON where it carries
 * JSON, in a body of at most 4 KB. Reads count against cloud save's read
 * limit, changes against its write limit.
 *
 *   GET    /api/folders                 the caller's folders, their team's, and what is filed in each
 *   POST   /api/folders                 { space, name }: a new folder (Team folders: the owner and admins)
 *   PATCH  /api/folders/:id             { name }: rename it
 *   DELETE /api/folders/:id             delete it; its designs go back to No folder
 *   PUT    /api/folders/items           { space, ownerId, projectId, folderId | null, share? }: file a design, or take it out
 *
 * Team folders' changes are audited (`team.folder.*`), without the names.
 */

export type FoldersDeps = {
  readonly db: D1Database;
  readonly config: AppConfig;
  readonly now: number;
  readonly ip: string | null;
  /** The signed-in account, or null. */
  readonly account: () => Promise<{ readonly id: string } | null>;
};

type Call = { readonly deps: FoldersDeps; readonly userId: string; readonly params: readonly string[]; readonly body: Record<string, unknown> };
type Route = { readonly method: string; readonly pattern: RegExp; readonly limit: ApiLimit; readonly body?: true; readonly handler: (call: Call) => Promise<Response> };

const BODY_MAX = 4 * 1024;

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}

const refuse = (status: number, code: string, message: string): Response => json({ code, message }, status);
const refused = (r: FolderRefusal): Response => refuse(r.status, r.code, r.message);

async function audit(call: Call, action: string, targetId: string, detail: Record<string, string> = {}): Promise<void> {
  await recordAudit(call.deps.db, { action, actorId: call.userId, targetType: 'design_folder', targetId, detail, ip: call.deps.ip }, call.deps.now);
}

const ROUTES: readonly Route[] = [
  {
    method: 'GET', pattern: /^$/, limit: API_LIMITS.cloudRead,
    handler: async (call) => json(await listFolders(call.deps.db, call.userId, call.deps.now)),
  },
  {
    method: 'POST', pattern: /^$/, limit: API_LIMITS.cloudWrite, body: true,
    handler: async (call) => {
      const result = await createFolder(call.deps.db, call.userId, call.body, call.deps.now);
      if (!result.ok) return refused(result);
      if (result.space === 'team') await audit(call, 'team.folder.created', result.folder.id, { team: result.ownerId });
      return json({ ok: true, folder: result.folder }, 201);
    },
  },
  {
    method: 'PUT', pattern: /^\/items$/, limit: API_LIMITS.cloudWrite, body: true,
    handler: async (call) => {
      const result = await fileDesign(call.deps.db, call.userId, call.body, call.deps.now);
      if (!result.ok) return refused(result);
      const projectId = String(call.body['projectId']);
      // Shared with the team by being put in a Team folder: recorded as Share records it.
      if (result.shared) {
        await recordAudit(call.deps.db, { action: 'team.design.shared', actorId: call.userId, targetType: 'cloud_project', targetId: projectId, detail: { via: 'folder' }, ip: call.deps.ip }, call.deps.now);
      }
      return json({ ok: true, folderId: result.folderId, shared: result.shared });
    },
  },
  {
    method: 'PATCH', pattern: /^\/([A-Za-z0-9-]{1,64})$/, limit: API_LIMITS.cloudWrite, body: true,
    handler: async (call) => {
      const id = call.params[0] ?? '';
      const result = await renameFolder(call.deps.db, call.userId, id, call.body, call.deps.now);
      if (!result.ok) return refused(result);
      if (result.space === 'team') await audit(call, 'team.folder.renamed', id);
      return json({ ok: true, name: result.name });
    },
  },
  {
    method: 'DELETE', pattern: /^\/([A-Za-z0-9-]{1,64})$/, limit: API_LIMITS.cloudWrite,
    handler: async (call) => {
      const id = call.params[0] ?? '';
      const result = await deleteFolder(call.deps.db, call.userId, id, call.deps.now);
      if (!result.ok) return refused(result);
      if (result.space === 'team') await audit(call, 'team.folder.deleted', id);
      return json({ ok: true });
    },
  },
];

function fromSite(request: Request, config: AppConfig, carriesBody: boolean): boolean {
  const origin = request.headers.get('Origin');
  if (origin === null || !config.origins.includes(origin)) return false;
  return !carriesBody || (request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json');
}

/** Answers a path under /api/folders, or null for any other path. */
export async function handleFoldersApi(request: Request, path: string, deps: FoldersDeps): Promise<Response | null> {
  if (path !== FOLDERS_API && !path.startsWith(`${FOLDERS_API}/`)) return null;
  const rest = path.slice(FOLDERS_API.length);
  let route: Route | null = null;
  let params: string[] = [];
  let known = false;
  for (const candidate of ROUTES) {
    const match = candidate.pattern.exec(rest);
    if (match === null) continue;
    known = true;
    if (candidate.method !== request.method) continue;
    route = candidate;
    params = match.slice(1);
    break;
  }
  if (route === null) return known ? refuse(405, 'METHOD_NOT_ALLOWED', 'Not like that.') : refuse(404, 'NOT_FOUND', 'There is nothing here.');
  const account = await deps.account();
  if (account === null) return refuse(401, 'UNAUTHORIZED', 'Sign in to keep folders in your account.');
  if (route.method !== 'GET' && !fromSite(request, deps.config, route.body === true)) return refuse(403, 'FORBIDDEN', 'Changes come from the site only.');
  const verdict = await takeApiAllowance(deps.db, route.limit, account.id, deps.now);
  if (!verdict.allowed) {
    return json({ code: 'TOO_MANY_REQUESTS', message: 'Too many changes for now. Wait a minute, then try again.' }, 429, { 'Retry-After': String(verdict.retryAfterSeconds) });
  }
  let body: Record<string, unknown> = {};
  if (route.body === true) {
    const bytes = await readCapped(request, BODY_MAX);
    if (bytes === null) return refuse(413, 'TOO_LARGE', 'That is too long to send.');
    try {
      const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object');
      body = parsed as Record<string, unknown>;
    } catch {
      return refuse(400, 'BAD_REQUEST', 'Send it as JSON.');
    }
  }
  return route.handler({ deps, userId: account.id, params, body });
}
