import { useCallback } from 'react';
import { getAccountState, refreshAccount } from '@/account/account';
import { requestSignIn } from '@/account/signIn';
import { describeProFeatures, exportNeedsAccount, proFeaturesIn, type ExportChoice } from '@/entitlements/proContent';
import type { Project } from '@/document/types';
import { useEditor } from '@/state/store';
import { saveAndLeave } from '@/ui/shell/reload';

/**
 * "Sign in to export" (D-177, D-187), asked at the export window's own Export.
 *
 * The owner: "only let signed out users to sign-in when exporting … users do
 * not need to login before they do anything on the app", and "The sign-in to
 * export is only applicable when pro content is used." So it is asked only
 * of someone signed out whose export uses something Pro (proContent.ts), and
 * at the window's Export rather than on opening it, since a picture's size is
 * chosen there. Every way into the window — the top bar, the phone's, ⌘E —
 * ends at that one button, so none of them can go round it.
 *
 * Since real accounts (D-187) the question is the sign-in sheet itself,
 * titled "Sign in to export" and saying why. Signing in with a code or a
 * passkey carries straight on with the export as chosen: the design, the
 * window and its choices are all as they were. Google leaves the page and
 * comes back to the studio, with the project saved first. Closing the sheet,
 * or Escape, changes nothing.
 */
export function useSignInToExport(project: Project): {
  /** Runs `go` now, or once the person has signed in, if this export asks first. */
  readonly ask: (choice: ExportChoice, go: () => void) => void;
} {
  const ask = useCallback((choice: ExportChoice, go: () => void) => {
    const decide = (): void => {
      if (!exportNeedsAccount(project, choice, getAccountState().status === 'signed-in')) { go(); return; }
      void requestSignIn({
        features: describeProFeatures(proFeaturesIn(project, choice)),
        leave: (url) => { saveAndLeave(useEditor.getState().project, url); },
      }).then((signedIn) => { if (signedIn) go(); });
    };
    // The page has only just opened and the server has not answered yet: wait for it, rather than ask someone already signed in.
    if (getAccountState().status === 'checking') void refreshAccount().then(decide);
    else decide();
  }, [project]);

  return { ask };
}
