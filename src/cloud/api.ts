import {
  CLOUD_API, CLOUD_PART_BYTES,
  type CloudDocument, type CloudProjectSummary, type CloudUsage, type CloudVersionSummary,
} from './rules';

/**
 * Cloud save's calls (D-195), to the Worker's `/api/cloud`. Every answer is
 * an outcome, never a throw: offline, signed out and "storage full" are
 * ordinary states the sync and the windows show, not errors.
 */

export type CloudFailure = {
  readonly ok: false;
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly body: Record<string, unknown>;
};

export type CloudOutcome<T> = { readonly ok: true; readonly data: T } | CloudFailure;

/** Failures that mean "try again when the connection is back". */
export function isOffline(failure: CloudFailure): boolean {
  return failure.code === 'OFFLINE' || failure.code === 'UNREACHABLE';
}

function failed(status: number, code: string, message = '', body: Record<string, unknown> = {}): CloudFailure {
  return { ok: false, status, code, message, body };
}

type Options = { readonly method?: string; readonly json?: unknown; readonly bytes?: Blob; readonly headers?: Record<string, string> };

async function request(path: string, options: Options = {}): Promise<Response | CloudFailure> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return failed(0, 'OFFLINE');
  const headers: Record<string, string> = { Accept: 'application/json', ...options.headers };
  if (options.json !== undefined) headers['Content-Type'] = 'application/json';
  try {
    return await fetch(`${CLOUD_API}${path}`, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      headers,
      ...(options.json !== undefined ? { body: JSON.stringify(options.json) } : options.bytes !== undefined ? { body: options.bytes } : {}),
    });
  } catch {
    return failed(0, typeof navigator !== 'undefined' && !navigator.onLine ? 'OFFLINE' : 'UNREACHABLE');
  }
}

export async function asJson<T>(path: string, options: Options = {}): Promise<CloudOutcome<T>> {
  const response = await request(path, options);
  if (!(response instanceof Response)) return response;
  const type = response.headers.get('Content-Type') ?? '';
  // No Worker in front (plain `npm run dev`): Vite answers with the page.
  if (!type.includes('application/json')) return failed(response.status, 'UNREACHABLE');
  let body: Record<string, unknown> = {};
  try { body = await response.json() as Record<string, unknown>; } catch { /* an empty answer */ }
  if (!response.ok) {
    return failed(response.status, typeof body['code'] === 'string' ? body['code'] : '', typeof body['message'] === 'string' ? body['message'] : '', body);
  }
  return { ok: true, data: body as T };
}

/**
 * Where a space's projects and media are: the account's own, or a team
 * design in its sharer's space (D-202), which the server reaches only for
 * people on the team it is shared with.
 */
type Paths = { readonly project: (id: string) => string; readonly media: (hash: string) => string };

const OWN: Paths = { project: (id) => `/projects/${encodeURIComponent(id)}`, media: (hash) => `/media/${hash}` };

function teamPaths(ownerId: string, projectId: string): Paths {
  const root = `/team/${encodeURIComponent(ownerId)}/${encodeURIComponent(projectId)}`;
  return { project: () => root, media: (hash) => `${root}/media/${hash}` };
}

function makeApi(paths: Paths) {
  return {
    usage: () => asJson<CloudUsage>('/usage'),
    projects: () => asJson<{ projects: CloudProjectSummary[] }>('/projects'),
    project: (id: string, version?: number) => asJson<{ id: string; name: string; version: number; currentVersion: number; document: CloudDocument }>(
      `${paths.project(id)}${version === undefined ? '' : `?version=${String(version)}`}`,
    ),
    save: (id: string, body: { baseVersion: number | null } & CloudDocument) => asJson<{ version: number }>(paths.project(id), { method: 'PUT', json: body }),
    remove: (id: string) => asJson<{ ok: true }>(paths.project(id), { method: 'DELETE' }),
    /** The design's small picture (D-221): the owner's own designs only, so never through a team's address. */
    sendPicture: (id: string, picture: Blob) => asJson<{ picture: string; changed: boolean }>(`${OWN.project(id)}/picture`, {
      method: 'PUT', bytes: picture, headers: { 'Content-Type': picture.type },
    }),
    versions: (id: string) => asJson<{ versions: CloudVersionSummary[]; versionsKept: number }>(`${paths.project(id)}/versions`),
    restore: (id: string, version: number) => asJson<{ version: number; name: string; document: CloudDocument }>(
      `${paths.project(id)}/versions/${String(version)}/restore`, { method: 'POST', json: {} },
    ),

    async hasMedia(hash: string): Promise<CloudOutcome<boolean>> {
      const response = await request(paths.media(hash), { method: 'HEAD' });
      if (!(response instanceof Response)) return response;
      if (response.status === 404) return { ok: true, data: false };
      if (response.ok) return { ok: true, data: true };
      return failed(response.status, response.status === 401 ? 'UNAUTHORIZED' : '');
    },

    async media(hash: string): Promise<CloudOutcome<Blob>> {
      const response = await request(paths.media(hash));
      if (!(response instanceof Response)) return response;
      if (!response.ok) return failed(response.status, response.status === 404 ? 'NOT_FOUND' : '');
      return { ok: true, data: await response.blob() };
    },

    /** Up to 8 MB in one request; larger in parts, each its own request. */
    async upload(hash: string, blob: Blob, kind: string, type: string): Promise<CloudOutcome<true>> {
      const at = paths.media(hash);
      if (blob.size <= CLOUD_PART_BYTES) {
        const result = await asJson<unknown>(at, { method: 'PUT', bytes: new Blob([blob], { type }), headers: { 'Content-Type': type, 'X-Media-Kind': kind } });
        return result.ok ? { ok: true, data: true } : result;
      }
      const started = await asJson<{ existed: boolean; uploadId?: string; partBytes?: number }>(`${at}/uploads`, { method: 'POST', json: { kind, type, bytes: blob.size } });
      if (!started.ok) return started;
      if (started.data.existed || started.data.uploadId === undefined) return { ok: true, data: true };
      const id = started.data.uploadId;
      const size = started.data.partBytes ?? CLOUD_PART_BYTES;
      const parts: { partNumber: number; etag: string }[] = [];
      for (let n = 1; (n - 1) * size < blob.size; n += 1) {
        const part = await asJson<{ partNumber: number; etag: string }>(`${at}/uploads/${id}/${String(n)}`, {
          method: 'PUT', bytes: blob.slice((n - 1) * size, n * size, type), headers: { 'Content-Type': type },
        });
        if (!part.ok) {
          void asJson(`${at}/uploads/${id}`, { method: 'DELETE' });
          return part;
        }
        parts.push(part.data);
      }
      const done = await asJson<unknown>(`${at}/uploads/${id}/complete`, { method: 'POST', json: { parts } });
      return done.ok ? { ok: true, data: true } : done;
    },
  };
}

export const cloudApi = makeApi(OWN);

/** The same calls for a team design, in its sharer's space (D-202). */
export function teamDesignApi(ownerId: string, projectId: string): CloudApi {
  return makeApi(teamPaths(ownerId, projectId));
}

export type CloudApi = typeof cloudApi;
