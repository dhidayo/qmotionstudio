import { cloudApi } from '@/cloud/api';
import { deleteProject } from '@/persist/db';
import type { LibraryDesign } from './model';

/**
 * Move to Bin, for now (D-219): the Bin is being built (2.3) and replaces
 * this file. Until it arrives this keeps today's delete, as the studio's
 * list of designs does it: asked first, then gone from this device and the
 * account. True once deleted, false if the person said no.
 */
export async function moveToBin(design: LibraryDesign): Promise<boolean> {
  if (!window.confirm(`Delete “${design.name}”? The Bin is coming soon. Until then, a deleted design cannot be brought back.`)) return false;
  if (design.summary !== null) await deleteProject(design.id);
  if (design.inAccount) {
    const gone = await cloudApi.remove(design.id);
    if (!gone.ok && gone.status !== 404) throw new Error(design.summary !== null ? 'Deleted from this device. It is still in your account; try again when you’re connected.' : 'Could not delete it from your account. Try again when you’re connected.');
  }
  return true;
}
