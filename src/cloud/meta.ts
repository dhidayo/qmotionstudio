import { createStore, del, get, keys, set } from 'idb-keyval';

/**
 * What this device remembers about cloud save (D-195), in a database of its
 * own (one database per store, D-068):
 *
 * - `h:<mediaId>`: a photo's SHA-256, so it is worked out once;
 * - `u:<account>:<hash>`: that the account has that file, so it is sent once;
 * - `s:<account>:<projectId>`: the version this device last saved or opened,
 *   and when, which a save sends as the version it last saw;
 * - `t:<account>:<projectId>`: a team design's space and the person's role
 *   in it (D-202);
 * - `p:<account>:<projectId>`: when the design's picture the account has was
 *   drawn (D-221), so a picture is sent only when it changed.
 *
 * Never anything that grants access: the server checks every request itself.
 */
const cloudStore = createStore('motion-studio-cloud', 'cloud');

export type SyncMark = { readonly version: number; readonly at: number };

export async function readHash(mediaId: string): Promise<string | null> {
  return (await get<string>(`h:${mediaId}`, cloudStore)) ?? null;
}

export async function writeHash(mediaId: string, hash: string): Promise<void> {
  await set(`h:${mediaId}`, hash, cloudStore);
}

export async function knownUploaded(account: string, hash: string): Promise<boolean> {
  return (await get<boolean>(`u:${account}:${hash}`, cloudStore)) === true;
}

export async function markUploaded(account: string, hash: string): Promise<void> {
  await set(`u:${account}:${hash}`, true, cloudStore);
}

export async function forgetUploaded(account: string, hash: string): Promise<void> {
  await del(`u:${account}:${hash}`, cloudStore);
}

export async function readSyncMark(account: string, projectId: string): Promise<SyncMark | null> {
  return (await get<SyncMark>(`s:${account}:${projectId}`, cloudStore)) ?? null;
}

export async function writeSyncMark(account: string, projectId: string, mark: SyncMark): Promise<void> {
  await set(`s:${account}:${projectId}`, mark, cloudStore);
}

export async function forgetSyncMark(account: string, projectId: string): Promise<void> {
  await del(`s:${account}:${projectId}`, cloudStore);
}

/** When the picture last sent to the account was drawn (D-221), or null when none has been sent from here. */
export async function readPictureMark(account: string, projectId: string): Promise<number | null> {
  return (await get<number>(`p:${account}:${projectId}`, cloudStore)) ?? null;
}

export async function writePictureMark(account: string, projectId: string, at: number): Promise<void> {
  await set(`p:${account}:${projectId}`, at, cloudStore);
}

/** After the account is deleted: what this device remembered about it. */
export async function forgetAccountMarks(account: string): Promise<void> {
  for (const key of await keys(cloudStore)) {
    const text = typeof key === 'string' ? key : '';
    if (text.startsWith(`u:${account}:`) || text.startsWith(`s:${account}:`) || text.startsWith(`t:${account}:`) || text.startsWith(`p:${account}:`)) await del(key, cloudStore);
  }
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * A team design on this device (D-202), `t:<account>:<projectId>`: whose
 * space it is in and the person's role there when last asked, so its saves
 * go to that space (or, for a viewer, nowhere). Grants nothing: the server
 * checks the team on every request.
 */
export type StoredTeamLink = {
  readonly ownerId: string;
  readonly ownerName: string;
  readonly role: 'owner' | 'admin' | 'editor' | 'viewer';
  readonly active: boolean;
  readonly endsAt: number | null;
  /** No longer shared with this person: kept only so the copy is never sent anywhere. */
  readonly lost?: boolean;
};

export async function readTeamLinks(account: string): Promise<Map<string, StoredTeamLink>> {
  const found = new Map<string, StoredTeamLink>();
  const prefix = `t:${account}:`;
  for (const key of await keys(cloudStore)) {
    if (typeof key !== 'string' || !key.startsWith(prefix)) continue;
    const link = await get<StoredTeamLink>(key, cloudStore);
    if (link !== undefined) found.set(key.slice(prefix.length), link);
  }
  return found;
}

export async function writeTeamLink(account: string, projectId: string, link: StoredTeamLink): Promise<void> {
  await set(`t:${account}:${projectId}`, link, cloudStore);
}

export async function forgetTeamLink(account: string, projectId: string): Promise<void> {
  await del(`t:${account}:${projectId}`, cloudStore);
}
