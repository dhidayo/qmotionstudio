import { createStore, del, get, keys, set, type UseStore } from 'idb-keyval';

/**
 * The Bin on this device (D-220), in a database of its own (one database per
 * store, D-068): which designs are binned, and which Bin changes still have to
 * reach the account.
 *
 * - `b:<projectId>`: the design is in the Bin. Its document, summary, picture
 *   and media stay where they are, so Restore puts it back exactly as it was;
 *   lists leave it out (`listProjects`, `listSummaries`).
 * - `q:<projectId>`: a Bin change made while the account could not be reached,
 *   sent when it can (src/library/binActions.ts `syncBin`).
 *
 * Works signed out: a binned design is kept until it is restored, deleted for
 * good, or 30 days pass. Imported by pages without the editor (Home, the
 * library): nothing here may import the editor's store, the renderer or React.
 */

export type BinMark = {
  readonly id: string;
  readonly name: string;
  /** When it was moved to the Bin; it is deleted for good 30 days later. */
  readonly binnedAt: number;
};

/** A Bin change still to send to the account it was made in. */
export type BinChange = {
  readonly id: string;
  readonly action: 'bin' | 'restore' | 'delete';
  readonly account: string;
  readonly at: number;
};

let bin: UseStore | null = null;

/** Opened on first use, so a page that never asks never opens the database. */
function binStore(): UseStore {
  bin ??= createStore('motion-studio-bin', 'bin');
  return bin;
}

const isMark = (value: unknown): value is BinMark => {
  if (typeof value !== 'object' || value === null) return false;
  const mark = value as Record<string, unknown>;
  return typeof mark['id'] === 'string' && typeof mark['name'] === 'string' && typeof mark['binnedAt'] === 'number';
};

const isChange = (value: unknown): value is BinChange => {
  if (typeof value !== 'object' || value === null) return false;
  const change = value as Record<string, unknown>;
  return typeof change['id'] === 'string' && typeof change['account'] === 'string'
    && (change['action'] === 'bin' || change['action'] === 'restore' || change['action'] === 'delete');
};

export async function readBinMark(id: string): Promise<BinMark | null> {
  const found = await get<unknown>(`b:${id}`, binStore());
  return isMark(found) ? found : null;
}

export async function writeBinMark(mark: BinMark): Promise<void> {
  await set(`b:${mark.id}`, mark, binStore());
}

export async function clearBinMark(id: string): Promise<void> {
  await del(`b:${id}`, binStore());
}

/** Every design binned on this device, newest binned first. */
export async function listBinMarks(): Promise<BinMark[]> {
  const store = binStore();
  const found: BinMark[] = [];
  for (const key of await keys(store)) {
    if (typeof key !== 'string' || !key.startsWith('b:')) continue;
    const mark = await get<unknown>(key, store);
    if (isMark(mark)) found.push(mark);
  }
  return found.sort((a, b) => b.binnedAt - a.binnedAt);
}

/**
 * The ids of the designs binned on this device. Never throws: a Bin that
 * cannot be read hides nothing, which loses nothing.
 */
export async function binnedOnDevice(): Promise<Set<string>> {
  try {
    const store = binStore();
    return new Set((await keys(store)).filter((key): key is string => typeof key === 'string' && key.startsWith('b:')).map((key) => key.slice(2)));
  } catch (error) {
    console.warn('Could not read the Bin on this device.', error);
    return new Set();
  }
}

/** Whether this design is in the Bin on this device. Never throws. */
export async function isBinnedOnDevice(id: string): Promise<boolean> {
  try {
    return await readBinMark(id) !== null;
  } catch {
    return false;
  }
}

/** Keeps a change to send; a later change to the same design replaces an earlier one. */
export async function queueBinChange(change: BinChange): Promise<void> {
  await set(`q:${change.id}`, change, binStore());
}

export async function dropBinChange(id: string): Promise<void> {
  await del(`q:${id}`, binStore());
}

export async function readBinChange(id: string): Promise<BinChange | null> {
  const found = await get<unknown>(`q:${id}`, binStore());
  return isChange(found) ? found : null;
}

/** The changes waiting to reach this account, oldest first. */
export async function binChangesFor(account: string): Promise<BinChange[]> {
  const store = binStore();
  const found: BinChange[] = [];
  for (const key of await keys(store)) {
    if (typeof key !== 'string' || !key.startsWith('q:')) continue;
    const change = await get<unknown>(key, store);
    if (isChange(change) && change.account === account) found.push(change);
  }
  return found.sort((a, b) => a.at - b.at);
}
