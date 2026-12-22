import { useEffect } from 'react';
import { create } from 'zustand';
import { FOLDERS_API, type Folder, type FolderSpace, type FoldersAnswer } from './folderRules';

/**
 * Folders (D-224): the calls to the Worker's `/api/folders`, and what the
 * library shows of them. Kept in the account, so a folder made on the phone
 * is on the computer the next time the library asks; the library asks when
 * it opens and whenever its tab comes back into view (`useFolderSync`).
 *
 * Every call is an outcome, never a throw, as cloud save's (src/cloud/api.ts).
 */

export type FolderFailure = { readonly ok: false; readonly status: number; readonly code: string; readonly message: string };
export type FolderOutcome<T> = ({ readonly ok: true } & T) | FolderFailure;

type Options = { readonly method?: string; readonly json?: unknown };

async function ask<T extends object>(path: string, options: Options = {}): Promise<FolderOutcome<T>> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return { ok: false, status: 0, code: 'OFFLINE', message: '' };
  let response: Response;
  try {
    response = await fetch(`${FOLDERS_API}${path}`, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(options.json === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(options.json === undefined ? {} : { body: JSON.stringify(options.json) }),
    });
  } catch {
    return { ok: false, status: 0, code: 'UNREACHABLE', message: '' };
  }
  // No Worker in front (plain `npm run dev`): Vite answers with the page.
  if (!(response.headers.get('Content-Type') ?? '').includes('application/json')) return { ok: false, status: response.status, code: 'UNREACHABLE', message: '' };
  let body: Record<string, unknown> = {};
  try { body = await response.json() as Record<string, unknown>; } catch { /* an empty answer */ }
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      code: typeof body['code'] === 'string' ? body['code'] : '',
      message: typeof body['message'] === 'string' ? body['message'] : '',
    };
  }
  return { ok: true, ...(body as T) };
}

/** Where a design goes: one kind of folder, and the folder (null: No folder). */
export type FileTarget = {
  readonly space: FolderSpace;
  /** Whose space the design is in: the person's own id for their designs. */
  readonly ownerId: string;
  readonly projectId: string;
  readonly folderId: string | null;
  /** Shares the person's own design with the team as it goes into a Team folder; sent only after saying who will see it. */
  readonly share?: boolean;
};

export const foldersApi = {
  list: (): Promise<FolderOutcome<FoldersAnswer>> => ask<FoldersAnswer>(''),
  create: (space: FolderSpace, name: string): Promise<FolderOutcome<{ folder: Folder }>> =>
    ask<{ folder: Folder }>('', { method: 'POST', json: { space, name } }),
  rename: (id: string, name: string): Promise<FolderOutcome<{ name: string }>> =>
    ask<{ name: string }>(`/${encodeURIComponent(id)}`, { method: 'PATCH', json: { name } }),
  remove: (id: string): Promise<FolderOutcome<object>> => ask<object>(`/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  file: (target: FileTarget): Promise<FolderOutcome<{ folderId: string | null; shared: boolean }>> =>
    ask<{ folderId: string | null; shared: boolean }>('/items', { method: 'PUT', json: target }),
};

/** A failed call's words, for the rail or the window to say. */
export function folderProblem(failure: FolderFailure): string {
  if (failure.code === 'OFFLINE' || failure.code === 'UNREACHABLE') return 'You’re offline. Folders need a connection.';
  if (failure.code === 'UNAUTHORIZED') return 'Sign in to keep your designs in folders.';
  if (failure.code === 'TOO_MANY_REQUESTS') return 'That is a lot of changes in a short time. Wait a minute, then try again.';
  return failure.message !== '' ? failure.message : 'That did not work. Try again.';
}

/** A change's answer: null when it worked, else what to say. */
export type Changed = string | null;

type FoldersState = {
  /** `idle` before the first ask; `ready` once answered (and while asking again). */
  status: 'idle' | 'loading' | 'ready' | 'failed';
  data: FoldersAnswer | null;
  problem: string | null;
  /** Asks the server; quiet when nothing changed. */
  load: () => Promise<void>;
  create: (space: FolderSpace, name: string) => Promise<{ readonly folder: Folder | null; readonly problem: Changed }>;
  rename: (id: string, name: string) => Promise<Changed>;
  remove: (id: string) => Promise<Changed>;
  file: (target: FileTarget) => Promise<Changed>;
  /** Forgets everything, on signing out. */
  reset: () => void;
};

let asking: Promise<void> | null = null;

export const useFolders = create<FoldersState>((set, get) => ({
  status: 'idle',
  data: null,
  problem: null,
  load: () => {
    // One question at a time: a second caller waits for the answer already on its way.
    if (asking !== null) return asking;
    if (get().data === null) set({ status: 'loading' });
    asking = foldersApi.list().then((result) => {
      if (result.ok) {
        const { ok: _ok, ...data } = result;
        set({ status: 'ready', data, problem: null });
      } else {
        set({ status: get().data === null ? 'failed' : 'ready', problem: folderProblem(result) });
      }
    }).finally(() => { asking = null; });
    return asking;
  },
  create: async (space, name) => {
    const result = await foldersApi.create(space, name);
    if (!result.ok) return { folder: null, problem: folderProblem(result) };
    await get().load();
    return { folder: result.folder, problem: null };
  },
  rename: async (id, name) => {
    const result = await foldersApi.rename(id, name);
    if (!result.ok) return folderProblem(result);
    await get().load();
    return null;
  },
  remove: async (id) => {
    const result = await foldersApi.remove(id);
    if (!result.ok) return folderProblem(result);
    await get().load();
    return null;
  },
  file: async (target) => {
    const result = await foldersApi.file(target);
    if (!result.ok) return folderProblem(result);
    await get().load();
    return null;
  },
  reset: () => { set({ status: 'idle', data: null, problem: null }); },
}));

/**
 * Keeps the folders current while a page shows them: asks once when
 * `signedIn` turns true, and again whenever the tab comes back into view,
 * so a change made on another device appears. Forgets them on signing out.
 */
export function useFolderSync(signedIn: boolean): void {
  useEffect(() => {
    const store = useFolders.getState();
    if (!signedIn) { store.reset(); return undefined; }
    void store.load();
    const onVisible = (): void => { if (document.visibilityState === 'visible') void useFolders.getState().load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); };
  }, [signedIn]);
}
