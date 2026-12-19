import { SCHEMA_VERSION } from '@/document/types';
import { writeProject } from '@/persist/db';
import { flushCloud } from '@/cloud/sync';
import { useEditor } from '@/state/store';

/**
 * The studio's way back to Home (D-213, D-215): the logo, on a computer and
 * on a phone, and Home in the phone's menu.
 *
 * Home is at `/home` for everyone, signed in or not. Before leaving, the
 * open design is written the way switching designs writes it: to this device
 * now, rather than when autosave gets round to it, and then whatever is
 * waiting for the account goes too. A failure is logged and the person still
 * goes; the design stays on this device either way.
 */

export const HOME_URL = '/home';

export async function saveForHome(): Promise<void> {
  try {
    await writeProject({ schemaVersion: SCHEMA_VERSION, project: useEditor.getState().project });
    await flushCloud();
  } catch (error: unknown) {
    console.error('Could not save before going Home.', error);
  }
}

export function goHome(): void {
  void saveForHome().finally(() => { location.assign(HOME_URL); });
}

/**
 * For a link to Home: a plain click saves first and then goes; a click with
 * a modifier, or the middle button, opens Home in a new tab as any link does,
 * and this tab keeps the design open, so nothing needs saving.
 */
export function homeLinkProps(): {
  readonly href: typeof HOME_URL;
  readonly onClick: (event: React.MouseEvent<HTMLAnchorElement>) => void;
} {
  return {
    href: HOME_URL,
    onClick: (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      goHome();
    },
  };
}
