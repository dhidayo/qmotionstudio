import { useSyncExternalStore } from 'react';
import { getAccountState, isDevAccount, subscribeAccount } from '@/account/account';
import { referencedMedia } from '@/document/select/media';
import { migrate } from '@/document/migrate';
import { SCHEMA_VERSION, type Project } from '@/document/types';
import { isBundledMediaId } from '@/media/sounds';
import type { MediaStore } from '@/media/store';
import { readMedia, readProject, writeMedia, writeProject } from '@/persist/db';
import { cloudApi, isOffline, type CloudFailure } from './api';
import {
  forgetUploaded, knownUploaded, markUploaded, readHash, readSyncMark, sha256Hex, writeHash, writeSyncMark,
} from './meta';
import { cloudTypeOf, type CloudDocument, type CloudMediaRef } from './rules';
import { createSyncQueue, type CloudSyncState, type SyncOutcome } from './syncQueue';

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

async function mediaRefs(account: string, project: Project): Promise<CloudMediaRef[] | SyncOutcome> {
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
    if (!await knownUploaded(account, hash)) {
      const has = await cloudApi.hasMedia(hash);
      if (!has.ok) return outcomeOf(has);
      if (!has.data) {
        const sent = await cloudApi.upload(hash, entry.blob, entry.kind, type);
        if (!sent.ok) {
          // A file the account will not take (a type or size the studio would refuse) does not stop the rest.
          if (sent.code !== 'UNSUPPORTED_MEDIA' && sent.code !== 'TOO_LARGE') return outcomeOf(sent);
          continue;
        }
      }
      await markUploaded(account, hash);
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
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const refs = await mediaRefs(account, stored.project);
    if (typeof refs === 'string') return refs;
    const mark = await readSyncMark(account, projectId);
    const result = await cloudApi.save(projectId, { baseVersion: mark?.version ?? null, schemaVersion: stored.schemaVersion, project: stored.project, media: refs });
    if (result.ok) {
      await writeSyncMark(account, projectId, { version: result.data.version, at: stored.savedAt });
      return 'saved';
    }
    if (result.code === 'CONFLICT') {
      const current = Number(result.body['currentVersion']);
      if (Number.isInteger(current)) await writeSyncMark(account, projectId, { version: current, at: stored.savedAt });
      onConflict(`“${stored.project.name}” was also changed on another device. Both are kept: yours is in its version history.`);
      return 'conflict';
    }
    if (result.code === 'MISSING_MEDIA' && attempt === 0) {
      // This device thought the account had a file it no longer has: send it again.
      const missing = Array.isArray(result.body['missing']) ? result.body['missing'] as string[] : [];
      for (const hash of missing) await forgetUploaded(account, hash);
      continue;
    }
    return outcomeOf(result);
  }
  return 'failed';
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
export async function storePulled(account: string, document: CloudDocument, asVersion: number): Promise<Pulled | string> {
  const raw = document.project as Project;
  const result = migrate({ ...raw, schemaVersion: document.schemaVersion });
  if (!result.ok) return result.reason;
  let missing = 0;
  for (const ref of document.media) {
    if (await readMedia(ref.id) !== null) continue;
    const file = await cloudApi.media(ref.hash);
    if (!file.ok) { missing += 1; continue; }
    const blob = new Blob([file.data], { type: ref.type });
    // Checked on arrival: a file that did not come whole is not kept.
    if (await sha256Hex(blob) !== ref.hash) { missing += 1; continue; }
    await writeMedia({ id: ref.id, kind: ref.kind, name: ref.name, blob });
    await writeHash(ref.id, ref.hash);
    await markUploaded(account, ref.hash);
  }
  await writeProject({ schemaVersion: SCHEMA_VERSION, project: result.project });
  const saved = await readProject(result.project.id);
  await writeSyncMark(account, result.project.id, { version: asVersion, at: saved?.savedAt ?? Date.now() });
  return { project: result.project, missing };
}

/** A project from the account, its current version. */
export async function pullProject(id: string): Promise<Pulled | string> {
  const account = cloudAccount();
  if (account === null) return 'Sign in to open projects from your account.';
  const response = await cloudApi.project(id);
  if (!response.ok) return isOffline(response) ? 'You’re offline. Projects in your account open once you’re back online.' : 'Could not open that project from your account.';
  return storePulled(account, response.data.document, response.data.currentVersion);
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
