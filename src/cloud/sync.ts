import { useSyncExternalStore } from 'react';
import { createStore, get, keys } from 'idb-keyval';
import { getAccountState, isDevAccount, subscribeAccount } from '@/account/account';
import { referencedMedia } from '@/document/select/media';
import { migrate } from '@/document/migrate';
import { SCHEMA_VERSION, type Project } from '@/document/types';
import { isBundledMediaId } from '@/media/sounds';
import type { MediaStore } from '@/media/store';
import { isBinnedOnDevice, writeBinMark } from '@/persist/bin';
import { readMedia, readProject, writeMedia, writeProject } from '@/persist/db';
import { readPicture } from '@/persist/summaries';
import { cloudApi, isOffline, teamDesignApi, type CloudApi, type CloudFailure } from './api';
import {
  forgetUploaded, knownUploaded, markUploaded, readHash, readPictureMark, readSyncMark, sha256Hex, writeHash, writePictureMark, writeSyncMark,
  type StoredTeamLink, type SyncMark,
} from './meta';
import { cloudTypeOf, type CloudDocument, type CloudMediaRef } from './rules';
import { createSyncQueue, type CloudSyncState, type SyncOutcome } from './syncQueue';
import { isTeamCopy, isViewOnly, loadTeamLinks, setTeamLink, teamLinkOf, type TeamLink } from './teamLinks';

/**
 * Cloud save in the studio (D-195): local-first.
 *
 * Signed out, none of this runs and nothing changes. Signed in, each save the
 * device's autosave makes (§13) asks the queue to send the project on: its
 * photos, clips and tracks first, each once per account by SHA-256, then the
 * document with the version this device last saw. Opening a project from the
 * account on another device downloads its document and any media that device
 * does not have, into the same local stores, and then it is an ordinary
 * local project that keeps syncing.
 *
 * The development stand-in account (`ms.devAccount`) has no server, so it
 * never syncs: the browser tests against Vite alone see no change.
 *
 * A team design (D-202) syncs the same way, to its sharer's space instead of
 * the person's own (./teamLinks.ts says which). A viewer's copy, or one whose
 * team licence has ended, is never sent: their changes stay on this device,
 * and the server would refuse them anyway.
 */

/** Who is signed in for cloud save, or null when it does not apply. */
export function cloudAccount(): string | null {
  const state = getAccountState();
  if (state.status !== 'signed-in' || isDevAccount()) return null;
  return state.account.id;
}

/* ── Status ─────────────────────────────────────────────────────────────── */

let status: CloudSyncState = 'idle';
const listeners = new Set<() => void>();

function setStatus(next: CloudSyncState): void {
  status = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useCloudStatus(): CloudSyncState {
  return useSyncExternalStore(subscribe, () => status, () => status);
}

export function useCloudAccount(): string | null {
  return useSyncExternalStore(subscribeAccount, cloudAccount, cloudAccount);
}

/** What the person is told when a save to the account was kept beside a newer one. */
let onConflict: (message: string) => void = () => undefined;

/* ── Sending a project ──────────────────────────────────────────────────── */

/** The media a project uses that is the person's own: not the samples, the sound library or empty slots. */
function ownMedia(project: Project): string[] {
  return [...referencedMedia(project)].filter((id) => !isBundledMediaId(id) && !id.startsWith('__empty_'));
}

/** The latest media store, so a queued run reads blobs already decoded rather than reading the disk again. */
let liveMedia: MediaStore | null = null;

/**
 * `space`: whose media this is, the account's own or a team design's sharer's
 * (D-202), for remembering what that space already has.
 */
async function mediaRefs(space: string, api: CloudApi, project: Project): Promise<CloudMediaRef[] | SyncOutcome> {
  const refs: CloudMediaRef[] = [];
  for (const id of ownMedia(project)) {
    const live = liveMedia?.get(id);
    const entry = live ?? await readMedia(id);
    // Not on this device (yet): the document still saves; the file follows with the next save that has it.
    if (!entry) continue;
    const type = cloudTypeOf(entry.kind, entry.blob.type, entry.name);
    if (type === null) continue;
    let hash = await readHash(id);
    if (hash === null) {
      hash = await sha256Hex(entry.blob);
      await writeHash(id, hash);
    }
    if (!await knownUploaded(space, hash)) {
      const has = await api.hasMedia(hash);
      if (!has.ok) return outcomeOf(has);
      if (!has.data) {
        const sent = await api.upload(hash, entry.blob, entry.kind, type);
        if (!sent.ok) {
          // A file the account will not take (a type or size the studio would refuse) does not stop the rest.
          if (sent.code !== 'UNSUPPORTED_MEDIA' && sent.code !== 'TOO_LARGE') return outcomeOf(sent);
          continue;
        }
      }
      await markUploaded(space, hash);
    }
    refs.push({ id, hash, kind: entry.kind, name: entry.name, type });
  }
  return refs;
}

function outcomeOf(failure: CloudFailure): SyncOutcome {
  if (isOffline(failure)) return 'offline';
  if (failure.status === 401) return 'signed-out';
  if (failure.code === 'STORAGE_FULL') return 'full';
  // Not switched on yet on this server: nothing to do, quietly.
  if (failure.code === 'CLOUD_UNAVAILABLE') return 'signed-out';
  return 'failed';
}

/** Sends one project, as it is saved on this device. */
export async function sendProject(projectId: string): Promise<SyncOutcome> {
  const account = cloudAccount();
  if (account === null) return 'signed-out';
  const stored = await readProject(projectId);
  if (stored === null) return 'saved';
  // A design in the Bin (D-220) is never sent: a save would bring it back on every device.
  if (await isBinnedOnDevice(projectId)) return 'saved';
  // A team design someone else shared goes to their space, and a view-only one nowhere (D-202).
  const link = teamLinkOf(projectId);
  const theirs = link !== null && link.ownerId !== account;
  if (theirs && isViewOnly(link)) return 'saved';
  const api = theirs ? teamDesignApi(link.ownerId, projectId) : cloudApi;
  const space = theirs ? link.ownerId : account;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const refs = await mediaRefs(space, api, stored.project);
    if (typeof refs === 'string') return refs;
    const mark = await readSyncMark(account, projectId);
    const result = await api.save(projectId, { baseVersion: mark?.version ?? null, schemaVersion: stored.schemaVersion, project: stored.project, media: refs });
    if (result.ok) {
      await writeSyncMark(account, projectId, { version: result.data.version, at: stored.savedAt });
      if (!theirs) await sendPicture(account, projectId);
      return 'saved';
    }
    if (result.code === 'CONFLICT') {
      const current = Number(result.body['currentVersion']);
      if (Number.isInteger(current)) await writeSyncMark(account, projectId, { version: current, at: stored.savedAt });
      onConflict(theirs
        ? `“${stored.project.name}” was also changed by someone else on your team. Both are kept: theirs is current, and yours is in its version history.`
        : `“${stored.project.name}” was also changed on another device. Both are kept: yours is in its version history.`);
      return 'conflict';
    }
    if (result.code === 'IN_BIN') {
      // Binned on another device since this one last heard: it goes in the Bin here too, and nothing more is sent.
      const at = Number(result.body['binnedAt']);
      await writeBinMark({ id: projectId, name: stored.project.name, binnedAt: Number.isFinite(at) ? at : Date.now() });
      return 'saved';
    }
    if (result.code === 'MISSING_MEDIA' && attempt === 0) {
      // This device thought the account had a file it no longer has: send it again.
      const missing = Array.isArray(result.body['missing']) ? result.body['missing'] as string[] : [];
      for (const hash of missing) await forgetUploaded(space, hash);
      continue;
    }
    if (theirs && (result.code === 'VIEW_ONLY' || result.code === 'TEAM_ENDED' || result.code === 'NOT_SHARED')) {
      // The team changed since this device last asked: say why once, and stop sending this one.
      await setTeamLink(projectId, { ...link, ...(result.code === 'NOT_SHARED' ? { lost: true } : result.code === 'TEAM_ENDED' ? { active: false } : { role: 'viewer' as const }) });
      onConflict(result.message !== '' ? result.message : 'This team design can no longer be changed from here.');
      return 'failed';
    }
    return outcomeOf(result);
  }
  return 'failed';
}

/* ── The design's picture (D-221) ──────────────────────────────────────── */

/** Pictures being sent now, so one drawn while its design saves is not sent twice. */
const sendingPictures = new Set<string>();

/**
 * Sends the person's own design's picture to the account, only when it is
 * not the one last sent from here: the picture is drawn at most every 30
 * seconds (src/persist/picture.ts), and a save sends nothing new when the
 * picture has not changed. Quiet: a picture that cannot go now goes with a
 * later save. A team design someone else shared is never sent: only its
 * owner sends its picture.
 */
async function sendPicture(account: string, projectId: string): Promise<void> {
  if (sendingPictures.has(projectId)) return;
  sendingPictures.add(projectId);
  try {
    const picture = await readPicture(projectId);
    if (picture === null || await readPictureMark(account, projectId) === picture.at) return;
    const sent = await cloudApi.sendPicture(projectId, new Blob([picture.bytes], { type: picture.type }));
    if (sent.ok) await writePictureMark(account, projectId, picture.at);
  } catch {
    // Only a picture: the design itself is saved.
  } finally {
    sendingPictures.delete(projectId);
  }
}

/**
 * After the studio has drawn and kept a design's picture: sent at once when
 * the design is already in the account, so the last picture of a session
 * does not wait for the next edit. A design not in the account yet sends
 * its picture with its first save.
 */
export async function cloudAfterPicture(projectId: string): Promise<void> {
  const account = cloudAccount();
  if (account === null) return;
  const link = teamLinkOf(projectId);
  if (link !== null && link.ownerId !== account) return;
  if (await readSyncMark(account, projectId) === null) return;
  await sendPicture(account, projectId);
}

/* ── Backing up from Home ───────────────────────────────────────────────── */

export type BackUpResult = {
  /** Sent and now current in the account. */
  readonly saved: number;
  /** The account had a newer save from elsewhere: both are kept (as in the studio). */
  readonly conflicts: number;
  /** Not sent: the account's storage is full. */
  readonly full: number;
  /** Not sent: no connection, signed out, or another failure. */
  readonly failed: number;
  /** Stopped early: no connection, or no longer signed in. */
  readonly stopped: 'offline' | 'signed-out' | null;
};

/**
 * Home's Back up now (D-213, D-216): sends the person's own designs from
 * this device to their account, each read from IndexedDB with its photos,
 * clips and tracks, exactly as the studio's cloud save sends them
 * (`sendProject`), one after another, without the studio or its stores.
 * Team copies of others' designs are never sent as the person's own: the
 * device's team links are read first. Stops at the first sign that nothing
 * more can go (no connection, signed out); a full account still lets each
 * design try, since a smaller one may fit.
 */
export async function backUpDesigns(ids: readonly string[], onProgress: (done: number, total: number) => void = () => undefined): Promise<BackUpResult> {
  const account = cloudAccount();
  const result = { saved: 0, conflicts: 0, full: 0, failed: 0, stopped: null as BackUpResult['stopped'] };
  if (account === null) return { ...result, failed: ids.length, stopped: 'signed-out' };
  await loadTeamLinks(account);
  const own = ids.filter((id) => !isTeamCopy(id));
  onProgress(0, own.length);
  for (const [index, id] of own.entries()) {
    const outcome = await sendProject(id);
    if (outcome === 'saved') result.saved += 1;
    else if (outcome === 'conflict') result.conflicts += 1;
    else if (outcome === 'full') result.full += 1;
    else {
      result.failed += 1;
      if (outcome === 'offline' || outcome === 'signed-out') {
        result.stopped = outcome;
        result.failed += own.length - index - 1;
        break;
      }
    }
    onProgress(index + 1, own.length);
  }
  return result;
}

/** Cloud save's own database (./meta.ts), opened here only when Home asks. */
let factsStore: ReturnType<typeof createStore> | null = null;

/**
 * What this device remembers about its designs and the account, for Home's
 * where-saved labels (D-216), read straight from cloud save's own database
 * (./meta.ts, the same keys): which designs are team copies of someone
 * else's (`t:`), and when each was last sent or fetched (`s:`). `account`
 * null reads every account's marks, for a browser that was signed in while
 * the server's answer is still on its way (or never comes, with no
 * connection), so team copies stay off the person's own list even then.
 */
export async function deviceCloudFacts(account: string | null): Promise<{ readonly teamCopies: Set<string>; readonly synced: Map<string, number> }> {
  const teamCopies = new Set<string>();
  const synced = new Map<string, number>();
  factsStore ??= createStore('motion-studio-cloud', 'cloud');
  const store = factsStore;
  for (const key of await keys(store)) {
    if (typeof key !== 'string') continue;
    const match = /^([ts]):([^:]+):(.+)$/.exec(key);
    if (match === null) continue;
    const [, kind, owner, projectId] = match as unknown as [string, 't' | 's', string, string];
    if (account !== null && owner !== account) continue;
    if (kind === 't') {
      const link = await get<StoredTeamLink>(key, store);
      if (link !== undefined && link.ownerId !== owner) teamCopies.add(projectId);
    } else {
      const mark = await get<SyncMark>(key, store);
      if (mark !== undefined) synced.set(projectId, Math.max(mark.at, synced.get(projectId) ?? 0));
    }
  }
  return { teamCopies, synced };
}

const queue = createSyncQueue({ run: sendProject, onState: setStatus });

let started = false;

/**
 * Once, from the studio: the online event, signing in and out, and what to
 * say about a conflict. Signing in sends the open project at once.
 */
export function startCloudSync(options: {
  readonly currentProject: () => Project;
  /** Calls back with the open project whenever it is replaced (each edit, or another project opened). */
  readonly watchProject: (listener: (project: Project) => void) => void;
  readonly tell: (message: string) => void;
}): void {
  onConflict = options.tell;
  if (started) return;
  started = true;
  void loadTeamLinks(cloudAccount());
  // The open project as it was before anything was done to it, and each one opened after.
  saw(options.currentProject());
  options.watchProject(saw);
  window.addEventListener('online', () => { queue.online(); });
  let was = cloudAccount();
  subscribeAccount(() => {
    const now = cloudAccount();
    if (now === was) return;
    was = now;
    queue.reset();
    void loadTeamLinks(now);
    // Signing in sends the open project, if it was worked on; an untouched one waits for an edit.
    const project = options.currentProject();
    if (now !== null && edited(project)) queue.request(project.id);
  });
}

/**
 * Each project as it was when this session first had it open. A project is
 * sent only once it differs (the store replaces the project on every edit),
 * so opening a project, or the starter design every new device shows, never
 * adds a version nobody made.
 */
const firstSeen = new Map<string, Project>();

function saw(project: Project): void {
  if (!firstSeen.has(project.id)) firstSeen.set(project.id, project);
}

function edited(project: Project): boolean {
  const seen = firstSeen.get(project.id);
  return seen !== undefined && seen !== project;
}

/** After the device's own save (useAutosave): send it on, if anyone is signed in. */
export function cloudAfterSave(project: Project, media: MediaStore): void {
  liveMedia = media;
  saw(project);
  if (cloudAccount() === null || !edited(project)) return;
  // A viewer's changes to a team design stay on this device (D-202).
  if (isViewOnly(teamLinkOf(project.id))) return;
  queue.request(project.id);
}

/** Before leaving a project for another: whatever is waiting goes now. */
export function flushCloud(): Promise<void> {
  return cloudAccount() === null ? Promise.resolve() : queue.flush();
}

/* ── Bringing a project down ────────────────────────────────────────────── */

export type Pulled = { readonly project: Project; readonly missing: number };

/**
 * Writes a document from the account to this device, with every file it
 * needs that this device does not have, then returns it ready to open.
 * `asVersion` is the version this device now stands on (for a save's base).
 */
export async function storePulled(account: string, document: CloudDocument, asVersion: number, from: { readonly api: CloudApi; readonly space: string } = { api: cloudApi, space: account }): Promise<Pulled | string> {
  const raw = document.project as Project;
  const result = migrate({ ...raw, schemaVersion: document.schemaVersion });
  if (!result.ok) return result.reason;
  let missing = 0;
  for (const ref of document.media) {
    if (await readMedia(ref.id) !== null) continue;
    const file = await from.api.media(ref.hash);
    if (!file.ok) { missing += 1; continue; }
    const blob = new Blob([file.data], { type: ref.type });
    // Checked on arrival: a file that did not come whole is not kept.
    if (await sha256Hex(blob) !== ref.hash) { missing += 1; continue; }
    await writeMedia({ id: ref.id, kind: ref.kind, name: ref.name, blob });
    await writeHash(ref.id, ref.hash);
    await markUploaded(from.space, ref.hash);
  }
  await writeProject({ schemaVersion: SCHEMA_VERSION, project: result.project });
  const saved = await readProject(result.project.id);
  await writeSyncMark(account, result.project.id, { version: asVersion, at: saved?.savedAt ?? Date.now() });
  return { project: result.project, missing };
}

/** A project from the account, its current version. */
export async function pullProject(id: string): Promise<Pulled | string> {
  const account = cloudAccount();
  if (account === null) return 'Sign in to open designs from your account.';
  const response = await cloudApi.project(id);
  if (!response.ok) return isOffline(response) ? 'You’re offline. Designs in your account open once you’re back online.' : 'Could not open that design from your account.';
  return storePulled(account, response.data.document, response.data.currentVersion);
}

/**
 * A team design (D-202), from its sharer's space: always the current
 * version, so a viewer's changes on this device never linger. Linked first,
 * so the copy is never sent as the person's own.
 */
export async function pullTeamDesign(ownerId: string, projectId: string, link: TeamLink): Promise<Pulled | string> {
  const account = cloudAccount();
  if (account === null) return 'Sign in to open your team’s designs.';
  const api = ownerId === account ? cloudApi : teamDesignApi(ownerId, projectId);
  const response = await api.project(projectId);
  if (!response.ok) {
    if (isOffline(response)) return 'You’re offline. Team designs open once you’re back online.';
    return response.message !== '' ? response.message : 'Could not open that team design.';
  }
  await setTeamLink(projectId, link);
  return storePulled(account, response.data.document, response.data.currentVersion, { api, space: ownerId });
}

/**
 * Whether the account has a newer version than this device: true when the
 * account moved on since this device last saved or opened it, and this
 * device has no edits of its own since then.
 */
export async function accountIsNewer(id: string, accountVersion: number): Promise<boolean> {
  const account = cloudAccount();
  if (account === null) return false;
  const mark = await readSyncMark(account, id);
  const local = await readProject(id);
  if (local === null) return true;
  if (mark === null) return false;
  return accountVersion > mark.version && local.savedAt <= mark.at;
}
