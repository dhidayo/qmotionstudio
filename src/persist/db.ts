import { createStore, del, get, keys, set } from 'idb-keyval';
import type { Project } from '@/document/types';
import type { MediaKind } from '@/media/store';
import { binnedOnDevice } from './bin';
import { deleteNotes } from './notes';
import { deleteSummary, writeSummary } from './summaries';
import { isUntouchedNew } from '@/document/untouched';

/**
 * §13's persistence. IndexedDB, never localStorage (§16).
 *
 * Two stores, because the two halves have completely different lifetimes and
 * sizes. A document is a few kilobytes of ids and numbers and is rewritten on
 * every edit; a photograph is megabytes and is written once and never touched
 * again. Putting them together would mean rewriting the photographs every time
 * someone dragged a slider.
 *
 * Media is keyed by `mediaId` and shared across projects, exactly as §5's
 * "the document holds only ids" implies — duplicating a project copies a list
 * of ids, not a pile of blobs.
 */

/*
 * One database per store, which is idb-keyval's own convention and not a
 * stylistic choice.
 *
 * `createStore(db, store)` opens the database at its default version and
 * creates only *its* object store in `onupgradeneeded`. Point three of them at
 * one database name and the first to open creates it at version 1 holding a
 * single store; the other two then find the database already at version 1, so
 * their upgrade never runs and every transaction against them throws
 * NotFoundError. The symptom is a save that fails forever and a reload that
 * finds nothing, which is exactly what it did.
 */
const projectStore = createStore('motion-studio-projects', 'projects');
const mediaStore = createStore('motion-studio-media', 'media');
const metaStore = createStore('motion-studio-meta', 'meta');
// Uploaded fonts (D-144): in a database of their own, as media is.
const fontStore = createStore('motion-studio-fonts', 'fonts');

/** What a saved project looks like on disk. */
export type StoredProject = {
  /** Mirrors `SCHEMA_VERSION` at the time of writing; `migrate` reads it. */
  readonly schemaVersion: number;
  readonly project: Project;
  readonly savedAt: number;
};

/**
 * A stored blob and the little that is needed to decode it again.
 *
 * Deliberately *not* the decoded form. An `ImageBitmap` cannot be stored, an
 * `AudioBuffer` would be many times the size of the file it came from, and a
 * `VideoClip` holds an open reader. Keeping the original blob and re-running
 * the same decoder the uploader uses means a restored project behaves
 * identically to one that was just imported, rather than nearly identically.
 */
export type StoredMedia = {
  readonly id: string;
  readonly kind: MediaKind;
  readonly name: string;
  readonly blob: Blob;
};

export async function readProject(id: string): Promise<StoredProject | null> {
  return (await get<StoredProject>(id, projectStore)) ?? null;
}

/**
 * Stamps `savedAt` itself rather than taking one.
 *
 * The moment a write happened is the store's own business, and asking callers
 * for it put a clock reading in every one of them — including inside React
 * components, where reading the clock while rendering is exactly the sort of
 * impurity that makes a component's output depend on when it ran.
 */
export async function writeProject(entry: Omit<StoredProject, 'savedAt'>): Promise<void> {
  // A new design nobody has touched is not kept (D-234): it would only add an empty design to Home.
  if (isUntouchedNew(entry.project)) return;
  const stored: StoredProject = { ...entry, savedAt: Date.now() };
  await set(entry.project.id, stored, projectStore);
  // Its summary for the list of designs (D-214), picture kept; never throws.
  await writeSummary(entry.project, stored.savedAt);
}

export async function deleteProject(id: string): Promise<void> {
  await del(id, projectStore);
  // Its private notes on this device go with it (D-210), and its summary and picture (D-214); neither throws.
  await deleteNotes(id);
  await deleteSummary(id);
}

/** When the browser was last asked to keep this site's storage (D-095, D-214); null if never. */
export async function readStorageAskedAt(): Promise<number | null> {
  const at = await get<unknown>('storageAskedAt', metaStore);
  return typeof at === 'number' && Number.isFinite(at) ? at : null;
}

export async function writeStorageAskedAt(at: number): Promise<void> {
  await set('storageAskedAt', at, metaStore);
}

/** The designs on this device, newest saved first; those in the Bin (D-220) only when asked for. */
export async function listProjects(options: { readonly includeBinned?: boolean } = {}): Promise<readonly StoredProject[]> {
  const [ids, binned] = await Promise.all([keys(projectStore), options.includeBinned === true ? new Set<string>() : binnedOnDevice()]);
  const entries = await Promise.all(ids.filter((id) => typeof id !== 'string' || !binned.has(id)).map((id) => get<StoredProject>(id, projectStore)));
  return entries
    .filter((entry): entry is StoredProject => entry !== undefined)
    .sort((a, b) => b.savedAt - a.savedAt);
}

/** The ids of every design on this device, binned ones included (D-220), without reading the documents. */
export async function projectIds(): Promise<string[]> {
  return (await keys(projectStore)).map(String);
}

/** How many bytes a stored file takes on this device, or null when it is not here (D-220). */
export async function mediaSize(id: string): Promise<number | null> {
  const record = await get<MediaRecord | LegacyMediaRecord>(id, mediaStore);
  if (!record) return null;
  return 'bytes' in record ? record.bytes.byteLength : record.blob.size;
}

/**
 * What is actually written: the file's bytes and its type, not the Blob.
 *
 * WebKit will not store a Blob in IndexedDB in a private window — every write
 * failed, the document saved anyway, and a reload reopened a project pointing
 * at photographs that were never kept: "when I refresh the page on mobile, the
 * pictures disappear" (D-111). Safari has also been unreliable reading Blobs
 * back in ordinary windows. An ArrayBuffer is plain data that every engine
 * stores, so the bytes go in and a Blob is rebuilt on the way out.
 */
type MediaRecord = {
  readonly id: string;
  readonly kind: MediaKind;
  readonly name: string;
  readonly type: string;
  readonly bytes: ArrayBuffer;
};

/** Written before D-111: the Blob itself. Still read, so nothing saved earlier is lost. */
type LegacyMediaRecord = StoredMedia;

export async function readMedia(id: string): Promise<StoredMedia | null> {
  const record = await get<MediaRecord | LegacyMediaRecord>(id, mediaStore);
  if (!record) return null;
  if ('bytes' in record) {
    return { id: record.id, kind: record.kind, name: record.name, blob: new Blob([record.bytes], { type: record.type }) };
  }
  return record;
}

export async function writeMedia(entry: StoredMedia): Promise<void> {
  const record: MediaRecord = {
    id: entry.id,
    kind: entry.kind,
    name: entry.name,
    type: entry.blob.type,
    bytes: await entry.blob.arrayBuffer(),
  };
  await set(entry.id, record, mediaStore);
}

export async function mediaIds(): Promise<readonly string[]> {
  return (await keys(mediaStore)).map(String);
}

export async function deleteMedia(id: string): Promise<void> {
  await del(id, mediaStore);
}

/** Which project to reopen on the next load. */
export async function readLastOpened(): Promise<string | null> {
  return (await get<string>('lastOpened', metaStore)) ?? null;
}

export async function writeLastOpened(id: string): Promise<void> {
  await set('lastOpened', id, metaStore);
}

/** An uploaded font, as its bytes (ArrayBuffers, as media, for WebKit — D-111). */
export type StoredFont = { readonly id: string; readonly name: string; readonly bytes: ArrayBuffer };

export async function writeFont(font: StoredFont): Promise<void> {
  await set(font.id, font, fontStore);
}

export async function readFont(id: string): Promise<StoredFont | null> {
  return (await get<StoredFont>(id, fontStore)) ?? null;
}

export async function listFonts(): Promise<readonly StoredFont[]> {
  const ids = await keys(fontStore);
  const found = await Promise.all(ids.map((id) => get<StoredFont>(id, fontStore)));
  return found.filter((font): font is StoredFont => font !== undefined);
}
