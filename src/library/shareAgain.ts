import { teamApi } from '@/cloud/teamApi';
import { useFolders } from './folders';

/**
 * "Share with the team again" after a restore (D-220): moving a design to
 * the Bin stops sharing it, and restoring never shares it again by itself.
 * This is the person's own choice, made from the notice. The folders are
 * asked again afterwards, as after any share (D-224). Resolves to what to
 * tell the person.
 */
export async function shareAgain(id: string): Promise<{ readonly words: string }> {
  const result = await teamApi.share(id);
  void refreshFolders();
  if (!result.ok) return { words: result.message !== '' ? result.message : 'Could not share that design. Try again from its menu.' };
  return { words: 'Shared with your team again.' };
}

/** Asks for the folder lists again where they have been asked for: after sharing, unsharing or a move. */
export async function refreshFolders(): Promise<void> {
  const store = useFolders.getState();
  if (store.status === 'idle') return;
  await store.load();
}
