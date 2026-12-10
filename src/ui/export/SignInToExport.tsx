import { useCallback, useState } from 'react';
import { isSignedIn, requestSignIn } from '@/entry/session';
import { describeProFeatures, exportNeedsAccount, proFeaturesIn, type ExportChoice, type ProFeature } from '@/entitlements/proContent';
import type { Project } from '@/document/types';
import { ConfirmDialog } from '@/ui/shell/ConfirmDialog';
import { SignInNotice } from '@/ui/shell/LegalLinks';

/**
 * "Sign in to export" (D-177), asked at the export window's own Export.
 *
 * The owner: "only let signed out users to sign-in when exporting … users do
 * not need to login before they do anything on the app", and "The sign-in to
 * export is only applicable when pro content is used." So it is asked only
 * of someone signed out whose export uses something Pro (proContent.ts), and
 * at the window's Export rather than on opening it, since a picture's size is
 * chosen there. Every way into the window — the top bar, the phone's, ⌘E —
 * ends at that one button, so none of them can go round it.
 *
 * Sign in and export signs in (`requestSignIn`, the one place a real account
 * flow will take over) and carries straight on with the export as chosen:
 * the design, the window and its choices are all as they were. Not now, or
 * Escape, closes it and changes nothing.
 */
export function useSignInToExport(project: Project): {
  /** Runs `go` now, or once the person has signed in, if this export asks first. */
  readonly ask: (choice: ExportChoice, go: () => void) => void;
  readonly prompt: React.JSX.Element | null;
} {
  const [pending, setPending] = useState<{ readonly features: readonly ProFeature[]; readonly go: () => void } | null>(null);

  const ask = useCallback((choice: ExportChoice, go: () => void) => {
    if (!exportNeedsAccount(project, choice, isSignedIn())) { go(); return; }
    setPending({ features: proFeaturesIn(project, choice), go });
  }, [project]);

  const prompt = pending === null ? null : (
    <SignInToExport
      features={pending.features}
      onSignIn={() => {
        void requestSignIn().then((signedIn) => {
          setPending(null);
          if (signedIn) pending.go();
        });
      }}
      onNotNow={() => { setPending(null); }}
    />
  );
  return { ask, prompt };
}

function SignInToExport({ features, onSignIn, onNotNow }: {
  readonly features: readonly ProFeature[];
  readonly onSignIn: () => void;
  readonly onNotNow: () => void;
}): React.JSX.Element {
  return (
    <ConfirmDialog
      title="Sign in to export"
      testId="sign-in-to-export"
      onCancel={onNotNow}
      // The shared question window (D-168): focus trapped, Escape is Not now, 44px answers on a phone.
      choices={[{ label: 'Sign in and export', onSelect: onSignIn, primary: true }, { label: 'Not now', onSelect: onNotNow }]}
    >
      <p>
        This export uses Pro features ({describeProFeatures(features)}). Sign in to export it.
      </p>
      <p>
        For now, signing in is on this device only: it stores no name or email, and your design stays just as it is.
      </p>
      <SignInNotice />
    </ConfirmDialog>
  );
}
