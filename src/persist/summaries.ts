import { createStore, del, get, keys, update, values, type UseStore } from 'idb-keyval';
import type { Project } from '@/document/types';
import { binnedOnDevice } from './bin';

/**
 * A small record for each design on this device (D-214), so a list of them
 * (Home, D-213) is drawn without reading every full document.
 *
 * A document is a few kilobytes and grows with every scene and layer; the
 * list needs its name, kind, shape, scene count and dates, and a small
 * picture. They are kept in a database of their own (D-068), keyed by the
 * project id, and written by `writeProject` and deleted by `deleteProject`
 * (src/persist/db.ts) so New, Save as, Make a copy, opening a design file and
 * team copies are all covered without their callers knowing.
 *
 * The picture is drawn in the studio after a save (src/persist/picture.ts)
 * and kept here, on this device only, as an ArrayBuffer: WebKit will not keep
 * a Blob in IndexedDB in a private window (D-111).
 *
 * Imported by the Home page's bundle: nothing here may import the editor's
 * store, the renderer or React.
 */

export type DesignSummary = {
  readonly id: string;
  readonly name: string;
  readonly mode: Project['mode'];      // 'showcase' = Image, 'motionAd' = Video
  readonly aspect: Project['aspect'];
  readonly scenes: number;             // scene count
  readonly createdAt: number;
  readonly savedAt: number;
  /** A small still of the design, kept on this device only. Absent until one has been drawn. */
  readonly picture?: { readonly type: string; readonly bytes: ArrayBuffer; readonly at: number };
};

export type DesignPicture = NonNullable<DesignSummary['picture']>;

/** A saved document as `writeProject` keeps it; only what a summary needs is read. */
type StoredDocument = { readonly project: Project; readonly savedAt: number };

let summaries: UseStore | null = null;
let projects: UseStore | null = null;

/** Opened on first use, so a page that never asks never opens the database. */
function summaryStore(): UseStore {
  summaries ??= createStore('motion-studio-summaries', 'summaries');
  return summaries;
}

/**
 * The documents' own store, the same one `db.ts` writes, read here only to
 * build the summaries of designs saved before summaries existed. Its own
 * handle rather than an import of db.ts, which imports this file.
 */
function projectStore(): UseStore {
  projects ??= createStore('motion-studio-projects', 'projects');
  return projects;
}

/** The summary's fields from a document, with the picture it already has. */
export function summaryOf(project: Project, savedAt: number, picture?: DesignPicture): DesignSummary {
  return {
    id: project.id,
    name: project.name,
    mode: project.mode,
    aspect: project.aspect,
    scenes: project.scenes.length,
    createdAt: project.createdAt,
    savedAt,
    ...(picture === undefined ? {} : { picture }),
  };
}

const isSummary = (value: unknown): value is DesignSummary => {
  if (typeof value !== 'object' || value === null) return false;
  const summary = value as Record<string, unknown>;
  return typeof summary['id'] === 'string' && typeof summary['name'] === 'string' && typeof summary['savedAt'] === 'number';
};

/**
 * With every write of a document (`writeProject`): its fields now, its
 * picture kept. In one transaction, so a picture written at the same moment
 * is not lost. Never throws: a summary that could not be written is removed
 * instead, so the next listing builds it again from the document.
 */
export async function writeSummary(project: Project, savedAt: number): Promise<void> {
  try {
    await update<DesignSummary | undefined>(project.id, (old) => summaryOf(project, savedAt, old?.picture), summaryStore());
  } catch (error) {
    console.warn('Could not keep the design’s summary.', error);
    await del(project.id, summaryStore()).catch(() => undefined);
  }
}

/** With the document (`deleteProject`): its summary and picture go too. Never throws. */
export async function deleteSummary(id: string): Promise<void> {
  try {
    await del(id, summaryStore());
  } catch (error) {
    console.warn('Could not delete the design’s summary.', error);
  }
}

/**
 * Keeps a design's picture. Only on a summary that is there: a design
 * deleted while its picture was being drawn stays deleted. True once kept.
 */
export async function writePicture(id: string, picture: DesignPicture): Promise<boolean> {
  let kept = false;
  try {
    if (!isSummary(await get<unknown>(id, summaryStore()))) return false;
    // In one transaction with the read, so fields written meanwhile are kept.
    await update<unknown>(id, (old) => {
      if (!isSummary(old)) return old;
      kept = true;
      return { ...old, picture };
    }, summaryStore());
  } catch (error) {
    console.warn('Could not keep the design’s picture.', error);
    return false;
  }
  return kept;
}

/** A design's picture on this device, or null when it has none yet (D-221 sends it to the account). Never throws. */
export async function readPicture(id: string): Promise<DesignPicture | null> {
  try {
    const summary = await get<unknown>(id, summaryStore());
    return isSummary(summary) ? summary.picture ?? null : null;
  } catch {
    return null;
  }
}

/**
 * Every design on this device, newest savedAt first, read from small summary records only.
 * Those in the Bin (D-220) only when asked for (`includeBinned`).
 *
 * Designs saved before summaries existed have none: each is built once from
 * its document (without a picture) and written, and from then on only the
 * summaries are read. The documents' keys are read every time, which is
 * cheap, so a summary left behind by a design deleted elsewhere is dropped.
 */
export async function listSummaries(options: { readonly includeBinned?: boolean } = {}): Promise<DesignSummary[]> {
  const [ids, found, binned] = await Promise.all([
    keys(projectStore()),
    values<unknown>(summaryStore()),
    // Designs in the Bin (D-220) are left out of every list but the Bin's own.
    options.includeBinned === true ? new Set<string>() : binnedOnDevice(),
  ]);
  const present = new Set(ids.map(String));
  const byId = new Map<string, DesignSummary>();
  for (const summary of found) {
    if (!isSummary(summary)) continue;
    if (present.has(summary.id)) byId.set(summary.id, summary);
    else await deleteSummary(summary.id);
  }
  for (const id of present) {
    if (byId.has(id)) continue;
    const stored = await get<StoredDocument>(id, projectStore());
    if (stored?.project === undefined) continue;
    const built = summaryOf(stored.project, stored.savedAt);
    byId.set(id, built);
    // Kept unless a write came first, which is newer.
    await update<DesignSummary | undefined>(id, (old) => old ?? built, summaryStore()).catch(() => undefined);
  }
  return [...byId.values()].filter((summary) => !binned.has(summary.id)).sort((a, b) => b.savedAt - a.savedAt);
}
