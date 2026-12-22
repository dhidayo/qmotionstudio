import { asJson, cloudApi, isOffline, type CloudOutcome } from '@/cloud/api';
import { BIN_KEEP_MS, daysLeft, purgeAt, type CloudBinnedDesign } from '@/cloud/binRules';
import { forgetSyncMark, readSyncMark, readTeamLinks } from '@/cloud/meta';
import type { CloudProjectSummary } from '@/cloud/rules';
import { cloudAccount } from '@/cloud/sync';
import { readKits } from '@/brand/kitStore';
import {
  binChangesFor, binnedOnDevice, clearBinMark, dropBinChange, listBinMarks, queueBinChange, readBinMark, writeBinMark, type BinMark,
} from '@/persist/bin';
import { deleteMedia, deleteProject, mediaIds, mediaSize, projectIds, readProject } from '@/persist/db';
import { listSummaries, type DesignPicture } from '@/persist/summaries';

/**
 * The Bin (D-220), for every page that shows designs: the studio's list of
 * designs, the library's Bin page and the studio's links. Nothing here
 * imports the editor's store, the renderer or React.
 *
 * - **Move to Bin** keeps everything and hides the design. On this device
 *   its document, picture and photos stay (`src/persist/bin.ts`); signed in,
 *   the account's copy is binned too (`POST /api/cloud/projects/:id/bin`), so
 *   other devices follow, and a design shared with the team stops being
 *   shared. Restore puts it back exactly where it was.
 * - **Delete forever** is the only step that asks first (in the page that
 *   offers it); it deletes the design here and in the account.
 * - Designs in the Bin are deleted for good 30 days after they were binned:
 *   the account's by the server's daily job, this device's by `syncBin`
 *   whenever the studio or the Bin opens, signed in or not.
 * - **Remove from this device** frees this device's space for a design that
 *   is safely in the account; it stays listed from the account and opens
 *   again from there.
 * - **Clear unused photos and videos** deletes this device's files that no
 *   design here (binned ones included) and no brand kit uses.
 *
 * A change made without a connection is kept and sent once the account can
 * be reached again (`syncBin`).
 */

/** A design as any list has it: at least its id and name; anything else is ignored. */
export type BinnableDesign = { readonly id: string; readonly name: string } & Readonly<Record<string, unknown>>;

/** A design in the Bin, on this device, in the account, or both. */
export type BinnedDesign = {
  readonly id: string;
  readonly name: string;
  readonly binnedAt: number;
  /** When it is deleted for good. */
  readonly purgeAt: number;
  readonly daysLeft: number;
  readonly onDevice: boolean;
  readonly inAccount: boolean;
  /** It was shared with the team when it was binned; binning stopped that. */
  readonly wasShared: boolean;
  /** Image or Video, its shape and its picture, when this device has its summary. */
  readonly mode?: 'showcase' | 'motionAd';
  readonly aspect?: string;
  readonly picture?: DesignPicture;
};

export type BinOutcome =
  | { readonly ok: true; readonly unshared?: boolean; readonly wasShared?: boolean; readonly waiting?: boolean }
  | { readonly ok: false; readonly message: string };

const binApi = {
  list: () => asJson<{ designs: CloudBinnedDesign[] }>('/bin'),
  bin: (id: string) => asJson<{ binnedAt: number; unshared: boolean }>(`/projects/${encodeURIComponent(id)}/bin`, { method: 'POST' }),
  restore: (id: string) => asJson<{ wasShared: boolean }>(`/projects/${encodeURIComponent(id)}/bin/restore`, { method: 'POST' }),
  remove: (id: string) => cloudApi.remove(id),
  empty: () => asJson<{ deleted: number; freedBytes: number }>('/bin/empty', { method: 'POST' }),
};

/** "Not there" answers that leave nothing to do: the account never had it, or no longer has it. */
const gone = (result: CloudOutcome<unknown>): boolean => !result.ok && result.status === 404;

/** No connection, or no server to ask (signed out of it, or cloud save not switched on). */
const unreachable = (result: CloudOutcome<unknown>): boolean => !result.ok && (isOffline(result) || result.code === 'CLOUD_UNAVAILABLE' || result.status === 401);

/** Sends a Bin change to the account now, or keeps it for later when the account cannot be reached. */
async function sendChange(account: string, id: string, action: 'bin' | 'restore' | 'delete'): Promise<CloudOutcome<Record<string, unknown>> | 'waiting'> {
  const result = action === 'bin' ? await binApi.bin(id) : action === 'restore' ? await binApi.restore(id) : await binApi.remove(id);
  if (result.ok || gone(result)) {
    await dropBinChange(id);
    return result;
  }
  if (unreachable(result)) {
    await queueBinChange({ id, action, account, at: Date.now() });
    return 'waiting';
  }
  return result;
}

/* ── Moving to the Bin and back ─────────────────────────────────────────── */

/**
 * Moves a design to the Bin: this device's copy, and the account's when
 * signed in. Accepts any design object with an id and a name. A copy of a
 * design someone else shared is not the person's to bin.
 */
export async function moveToBin(design: BinnableDesign): Promise<BinOutcome> {
  const account = cloudAccount();
  if (account !== null) {
    const link = (await readTeamLinks(account)).get(design.id);
    if (link !== undefined && link.ownerId !== account) {
      return { ok: false, message: 'This design was shared by someone on your team, so only they can move it to the Bin.' };
    }
  }
  const at = Date.now();
  const local = await readProject(design.id);
  // Kept even for a design only in the account, so it disappears from this device's lists at once.
  await writeBinMark({ id: design.id, name: local?.project.name ?? design.name, binnedAt: at });
  if (account === null) return { ok: true };
  const sent = await sendChange(account, design.id, 'bin');
  if (sent === 'waiting') return { ok: true, waiting: true };
  if (sent.ok) {
    const binnedAt = Number(sent.data['binnedAt']);
    // The account's time rules, so every device counts the same 30 days.
    if (Number.isFinite(binnedAt)) await writeBinMark({ id: design.id, name: local?.project.name ?? design.name, binnedAt });
    return { ok: true, unshared: sent.data['unshared'] === true };
  }
  if (gone(sent)) return { ok: true };
  await clearBinMark(design.id);
  return { ok: false, message: sent.message !== '' ? sent.message : 'Could not move that design to the Bin. Try again.' };
}

/** Takes a design out of the Bin, back where it was, here and in the account. */
export async function restoreFromBin(id: string): Promise<BinOutcome> {
  const account = cloudAccount();
  if (account === null) {
    await clearBinMark(id);
    return { ok: true };
  }
  const sent = await sendChange(account, id, 'restore');
  if (sent === 'waiting') {
    // Not in the account's Bin as far as this device knows: restored here now, there when it can be.
    await clearBinMark(id);
    return { ok: true, waiting: true };
  }
  if (!sent.ok && !gone(sent)) {
    return { ok: false, message: sent.message !== '' ? sent.message : 'Could not restore that design. Try again.' };
  }
  await clearBinMark(id);
  return { ok: true, wasShared: sent.ok && sent.data['wasShared'] === true };
}

/**
 * Deletes a design for good: this device's document, notes, picture and the
 * photos and videos no other design here uses, and the account's copy with
 * every version. The page asks first.
 */
export async function deleteForever(id: string): Promise<BinOutcome> {
  const account = cloudAccount();
  if (account !== null) {
    const sent = await sendChange(account, id, 'delete');
    if (sent !== 'waiting' && !sent.ok && !gone(sent)) {
      return { ok: false, message: sent.message !== '' ? sent.message : 'Could not delete that design. Try again.' };
    }
    await forgetSyncMark(account, id);
  }
  await deleteLocalCopy(id);
  await clearBinMark(id);
  return { ok: true };
}

/** Deletes every design in the Bin for good, here and in the account. */
export async function emptyBin(): Promise<BinOutcome & { readonly deleted?: number }> {
  const account = cloudAccount();
  const marks = await listBinMarks();
  if (account !== null) {
    const result = await binApi.empty();
    if (!result.ok && !unreachable(result)) return { ok: false, message: result.message !== '' ? result.message : 'Could not empty the Bin. Try again.' };
    if (!result.ok) {
      // No connection: this device's designs go now, the account's when it is back.
      for (const mark of marks) await queueBinChange({ id: mark.id, action: 'delete', account, at: Date.now() });
    }
  }
  for (const mark of marks) {
    if (account !== null) await forgetSyncMark(account, mark.id);
    await deleteLocalCopy(mark.id);
    await clearBinMark(mark.id);
  }
  return { ok: true, deleted: marks.length };
}

/* ── Listing and keeping up with other devices ──────────────────────────── */

/**
 * Brings the Bin on this device and the account's into line, and deletes
 * what has been in it for 30 days. Waiting changes go first; then a design
 * the account binned is binned here, one restored elsewhere comes back
 * here, and one deleted for good elsewhere goes from here too. Only designs
 * this device has saved to or opened from the account are followed, so a
 * design never sent there is never touched. Returns the account's Bin, or
 * null when it could not be asked.
 */
export async function syncBin(now: number = Date.now()): Promise<CloudBinnedDesign[] | null> {
  // Thirty days on this device, signed in or not.
  for (const mark of await listBinMarks()) {
    if (mark.binnedAt + BIN_KEEP_MS <= now) {
      await deleteLocalCopy(mark.id);
      await clearBinMark(mark.id);
    }
  }
  const account = cloudAccount();
  if (account === null) return null;
  for (const change of await binChangesFor(account)) {
    const sent = await sendChange(account, change.id, change.action);
    if (sent === 'waiting') return null;
  }
  const [binned, listed] = await Promise.all([binApi.list(), cloudApi.projects()]);
  if (!binned.ok || !listed.ok) return null;
  const inAccountBin = new Map(binned.data.designs.map((d) => [d.id, d]));
  const active = new Set(listed.data.projects.map((p) => p.id));
  const marks = new Map((await listBinMarks()).map((m) => [m.id, m]));
  for (const id of await projectIds()) {
    const there = inAccountBin.get(id);
    const mark = marks.get(id);
    if (there !== undefined) {
      if (mark?.binnedAt !== there.binnedAt) await writeBinMark({ id, name: mark?.name ?? there.name, binnedAt: there.binnedAt });
      continue;
    }
    if (mark === undefined) continue;
    // Followed only once this device has had it in this account.
    if (await readSyncMark(account, id) === null) continue;
    if (active.has(id)) await clearBinMark(id);
    else {
      await deleteLocalCopy(id);
      await clearBinMark(id);
      await forgetSyncMark(account, id);
    }
  }
  // A design only in the account, binned here while it could not be reached and restored elsewhere since.
  for (const mark of marks.values()) {
    if (active.has(mark.id) && await readProject(mark.id) === null) await clearBinMark(mark.id);
  }
  return binned.data.designs;
}

/** Everything in the Bin, this device's and the account's together, newest binned first. */
export async function listBin(now: number = Date.now()): Promise<BinnedDesign[]> {
  const account = await syncBin(now).catch((error: unknown) => {
    console.warn('Could not bring the Bin up to date with the account.', error);
    return null;
  });
  const [marks, summaries, ids] = await Promise.all([listBinMarks(), listSummaries({ includeBinned: true }), projectIds()]);
  const onDevice = new Set(ids);
  const summary = new Map(summaries.map((s) => [s.id, s]));
  const byId = new Map<string, BinnedDesign>();
  const extra = (id: string): Partial<BinnedDesign> => {
    const s = summary.get(id);
    return s === undefined ? {} : { mode: s.mode, aspect: s.aspect, ...(s.picture === undefined ? {} : { picture: s.picture }) };
  };
  for (const design of account ?? []) {
    byId.set(design.id, {
      id: design.id, name: design.name, binnedAt: design.binnedAt, purgeAt: design.purgeAt, daysLeft: daysLeft(design.binnedAt, now),
      onDevice: onDevice.has(design.id), inAccount: true, wasShared: design.wasShared, ...extra(design.id),
    });
  }
  for (const mark of marks) {
    if (byId.has(mark.id)) continue;
    // A mark for a design neither here nor in the account's Bin (asked just now) is a leftover: nothing to show.
    if (!onDevice.has(mark.id) && account !== null) continue;
    byId.set(mark.id, {
      id: mark.id, name: mark.name, binnedAt: mark.binnedAt, purgeAt: purgeAt(mark.binnedAt), daysLeft: daysLeft(mark.binnedAt, now),
      onDevice: onDevice.has(mark.id), inAccount: false, wasShared: false, ...extra(mark.id),
    });
  }
  return [...byId.values()].sort((a, b) => b.binnedAt - a.binnedAt);
}

/** A design in the Bin, on this device or in the account, or null; for a link that names it. */
export async function findInBin(id: string): Promise<BinMark | null> {
  const mark = await readBinMark(id);
  if (mark !== null) return mark;
  if (cloudAccount() === null) return null;
  const listed = await binApi.list();
  const there = listed.ok ? listed.data.designs.find((d) => d.id === id) : undefined;
  return there === undefined ? null : { id: there.id, name: there.name, binnedAt: there.binnedAt };
}

/** The ids hidden from lists on this device because they are in the Bin. */
export { binnedOnDevice };

/* ── Removing from this device ──────────────────────────────────────────── */

/**
 * Of these designs on this device, the ones safely in the account: this
 * device saved or opened the version the account has now, and has changed
 * nothing since. `accountList` is the account's list, as the page already
 * asked for it. Empty signed out.
 */
export async function removableFromDevice(ids: readonly string[], accountList: readonly CloudProjectSummary[]): Promise<Set<string>> {
  const account = cloudAccount();
  const safe = new Set<string>();
  if (account === null) return safe;
  const current = new Map(accountList.map((p) => [p.id, p.currentVersion]));
  const links = await readTeamLinks(account);
  for (const id of ids) {
    const version = current.get(id);
    if (version === undefined) continue;
    const link = links.get(id);
    if (link !== undefined && link.ownerId !== account) continue;
    const [mark, stored] = await Promise.all([readSyncMark(account, id), readProject(id)]);
    if (mark === null || stored === null) continue;
    if (mark.version === version && stored.savedAt <= mark.at) safe.add(id);
  }
  return safe;
}

/**
 * Removes this device's copy of a design that is safely in the account,
 * with the photos and videos no other design here uses. It stays listed
 * from the account and opens again from there. Checked again here, with the
 * account asked afresh, whatever the page showed.
 */
export async function removeFromDevice(id: string): Promise<BinOutcome> {
  const account = cloudAccount();
  if (account === null) return { ok: false, message: 'Sign in first: only designs saved in your account can be removed from this device.' };
  const listed = await cloudApi.projects();
  if (!listed.ok) {
    return { ok: false, message: isOffline(listed) ? 'You’re offline. Designs can be removed from this device once you’re back online.' : 'Could not check your account. Try again.' };
  }
  if (!(await removableFromDevice([id], listed.data.projects)).has(id)) {
    return { ok: false, message: 'This design has changes that are not in your account yet, so it stays on this device.' };
  }
  await deleteLocalCopy(id);
  // The account's copy is now the only one: opening it brings it down as new.
  await forgetSyncMark(account, id);
  return { ok: true };
}

/* ── Photos and videos no design uses ───────────────────────────────────── */

/** Files added in the last few minutes are kept: a studio open in another tab may not have saved the design that uses them yet. */
const FRESH_MS = 10 * 60_000;

/** When a file was added, from its id (`upload:<time>:<n>`, `upload:brand-<time>`), or null when the id does not say. */
function addedAt(id: string): number | null {
  const match = /^upload:(?:brand-)?([0-9a-z]+)(?::|$)/.exec(id);
  if (match?.[1] === undefined) return null;
  const at = parseInt(match[1], 36);
  return Number.isFinite(at) ? at : null;
}

/** Every string anywhere in a value: a design's media ids, whatever version of the document it is. */
function stringsIn(value: unknown, into: Set<string>): void {
  if (typeof value === 'string') { into.add(value); return; }
  if (Array.isArray(value)) { for (const item of value) stringsIn(item, into); return; }
  if (typeof value === 'object' && value !== null) for (const item of Object.values(value)) stringsIn(item, into);
}

/**
 * The files this device keeps that something still uses: every design here,
 * binned ones included, every brand kit, the open design (`inUse`), and
 * files added in the last few minutes. Generous on purpose: a file kept by
 * mistake costs space, a file deleted by mistake costs a photo.
 */
async function filesInUse(inUse: Iterable<string>, now: number): Promise<{ readonly keep: Set<string>; readonly all: readonly string[] }> {
  const all = await mediaIds();
  const used = new Set<string>(inUse);
  for (const id of await projectIds()) {
    const stored = await readProject(id);
    if (stored !== null) stringsIn(stored.project, used);
  }
  stringsIn(readKits(), used);
  const keep = new Set(all.filter((id) => {
    if (used.has(id)) return true;
    const at = addedAt(id);
    return at !== null && now - at < FRESH_MS;
  }));
  return { keep, all };
}

export type UnusedMedia = { readonly count: number; readonly bytes: number };

/** How many of this device's photos and videos nothing uses, and the space they take. */
export async function findUnusedMedia(inUse: Iterable<string> = [], now: number = Date.now()): Promise<UnusedMedia> {
  const { keep, all } = await filesInUse(inUse, now);
  let count = 0;
  let bytes = 0;
  for (const id of all) {
    if (keep.has(id)) continue;
    count += 1;
    bytes += await mediaSize(id) ?? 0;
  }
  return { count, bytes };
}

/**
 * Deletes this device's photos and videos that nothing uses (worked out
 * again now, not from an earlier count). The account's copies are not
 * touched. Returns what was cleared.
 */
export async function clearUnusedMedia(inUse: Iterable<string> = [], now: number = Date.now()): Promise<UnusedMedia> {
  const { keep, all } = await filesInUse(inUse, now);
  let count = 0;
  let bytes = 0;
  for (const id of all) {
    if (keep.has(id)) continue;
    bytes += await mediaSize(id) ?? 0;
    await deleteMedia(id);
    count += 1;
  }
  return { count, bytes };
}

/* ── This device's copy ─────────────────────────────────────────────────── */

/** Deletes this device's copy of a design and the files only it used here. Never touches the account. */
async function deleteLocalCopy(id: string): Promise<void> {
  const stored = await readProject(id);
  if (stored === null) return;
  const mine = new Set<string>();
  stringsIn(stored.project, mine);
  await deleteProject(id);
  if (mine.size === 0) return;
  const { keep } = await filesInUse([], Date.now());
  for (const mediaId of await mediaIds()) {
    if (mine.has(mediaId) && !keep.has(mediaId)) await deleteMedia(mediaId);
  }
}

export type { BinMark };
