import { useEffect } from 'react';
import { create } from 'zustand';
import { FOLDERS_API, type Folder, type FolderItem, type FolderSpace, type FoldersAnswer } from './folderRules';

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
let askingAt = -1;
/** Bumped by each change shown before the server answers; an answer asked for before it is older than the screen. */
let version = 0;
let inFlight = 0;

/** Both spaces' folders and items, changed alike. */
function inSpaces(data: FoldersAnswer, change: (space: FolderSpace, part: { readonly folders: readonly Folder[]; readonly items: readonly FolderItem[] }) => { folders: readonly Folder[]; items: readonly FolderItem[] }): FoldersAnswer {
  const personal = change('personal', data.personal);
  const team = data.team === null ? null : { ...data.team, ...change('team', data.team) };
  return { ...data, personal, team };
}

export const useFolders = create<FoldersState>((set, get) => {
  /**
   * Shows a change at once (performance pass, 24 December 2026), then sends it.
   * Refused, the folders go back as they were and the reason is given; once
   * nothing else is on its way, the folders are read again.
   */
  const change = async (local: (data: FoldersAnswer) => FoldersAnswer, run: () => Promise<FolderOutcome<unknown>>): Promise<Changed> => {
    const before = get().data;
    version += 1;
    inFlight += 1;
    if (before !== null) set({ data: local(before) });
    let result: FolderOutcome<unknown>;
    try {
      result = await run();
    } catch {
      result = { ok: false, status: 0, code: 'UNREACHABLE', message: '' };
    } finally {
      inFlight -= 1;
    }
    if (!result.ok && before !== null && inFlight === 0) set({ data: before });
    if (inFlight === 0) await get().load();
    return result.ok ? null : folderProblem(result);
  };

  return {
    status: 'idle',
    data: null,
    problem: null,
    load: () => {
      // A change on its way reads them again itself when it is done.
      if (inFlight > 0) return Promise.resolve();
      // One question at a time: a second caller waits for the answer already on its way, unless the screen changed since.
      if (asking !== null && askingAt === version) return asking;
      if (get().data === null) set({ status: 'loading' });
      const at = version;
      const request: Promise<void> = foldersApi.list().then((result) => {
        if (at !== version || inFlight > 0) return;
        if (result.ok) {
          const { ok: _ok, ...data } = result;
          set({ status: 'ready', data, problem: null });
        } else {
          set({ status: get().data === null ? 'failed' : 'ready', problem: folderProblem(result) });
        }
      }).finally(() => { if (asking === request) asking = null; });
      asking = request;
      askingAt = at;
      return request;
    },
    create: async (space, name) => {
      const result = await foldersApi.create(space, name);
      if (!result.ok) return { folder: null, problem: folderProblem(result) };
      await get().load();
      return { folder: result.folder, problem: null };
    },
    rename: async (id, name) => change(
      (data) => inSpaces(data, (_space, part) => ({ folders: part.folders.map((f) => (f.id === id ? { ...f, name: name.trim() } : f)), items: part.items })),
      () => foldersApi.rename(id, name),
    ),
    remove: async (id) => change(
      (data) => inSpaces(data, (_space, part) => ({ folders: part.folders.filter((f) => f.id !== id), items: part.items.filter((i) => i.folderId !== id) })),
      () => foldersApi.remove(id),
    ),
    file: async (target) => change(
      (data) => inSpaces(data, (space, part) => {
        if (space !== target.space) return { folders: part.folders, items: part.items };
        const others = part.items.filter((i) => !(i.ownerId === target.ownerId && i.projectId === target.projectId));
        return { folders: part.folders, items: target.folderId === null ? others : [...others, { folderId: target.folderId, ownerId: target.ownerId, projectId: target.projectId }] };
      }),
      () => foldersApi.file(target),
    ),
    reset: () => { set({ status: 'idle', data: null, problem: null }); },
  };
});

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
