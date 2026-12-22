import { accountIsNewer, backUpDesigns, cloudAccount, pullProject } from '@/cloud/sync';
import { cleanName, copyName } from '@/document/designName';
import { readProject, writeProject, type StoredProject } from '@/persist/db';
import type { LibraryDesign } from './model';

/**
 * Rename and Make a copy from the library (D-219), without opening the
 * design: each works on this device's copy, as the studio's own list does,
 * and when the person is signed in the change goes to the account the way
 * every saved design does (`backUpDesigns`, the studio's cloud save). A
 * design only in the account, or newer there, is fetched first, so nothing
 * changed on another device is written over.
 */

export type ActionResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

async function latestOnDevice(design: LibraryDesign): Promise<StoredProject | string> {
  const signedIn = cloudAccount() !== null;
  const fetchFirst = design.summary === null
    || (signedIn && design.inAccount && design.currentVersion !== null && await accountIsNewer(design.id, design.currentVersion));
  if (fetchFirst) {
    const pulled = await pullProject(design.id);
    if (typeof pulled === 'string') return pulled;
  }
  return await readProject(design.id) ?? 'That design is no longer on this device.';
}

/** Sends a changed design to the account, quietly; it is saved on this device whatever happens. */
function sendOn(id: string): void {
  if (cloudAccount() === null) return;
  void backUpDesigns([id]).catch((error: unknown) => { console.warn('Could not send the design to the account yet.', error); });
}

/** The design under a new name, cleaned by the studio's rules (at most 80 characters, never empty). */
export async function renameDesign(design: LibraryDesign, typed: string): Promise<ActionResult<string>> {
  const name = cleanName(typed, design.name);
  if (name === design.name) return { ok: true, value: name };
  try {
    const stored = await latestOnDevice(design);
    if (typeof stored === 'string') return { ok: false, message: stored };
    await writeProject({ schemaVersion: stored.schemaVersion, project: { ...stored.project, name, updatedAt: Date.now() } });
    sendOn(design.id);
    return { ok: true, value: name };
  } catch (error: unknown) {
    console.error('Could not rename the design.', error);
    return { ok: false, message: 'Could not save the new name. Try again.' };
  }
}

/** A copy beside the original, "Spring sale copy", saved on this device; the original is untouched. */
export async function copyDesign(design: LibraryDesign): Promise<ActionResult<{ readonly id: string; readonly name: string }>> {
  try {
    const stored = await latestOnDevice(design);
    if (typeof stored === 'string') return { ok: false, message: stored };
    const now = Date.now();
    const copy = { ...stored.project, id: `prj_${crypto.randomUUID().slice(0, 8)}`, name: copyName(stored.project.name), createdAt: now, updatedAt: now };
    await writeProject({ schemaVersion: stored.schemaVersion, project: copy });
    sendOn(copy.id);
    return { ok: true, value: { id: copy.id, name: copy.name } };
  } catch (error: unknown) {
    console.error('Could not copy the design.', error);
    return { ok: false, message: 'Could not make a copy. This device may be out of storage.' };
  }
}
