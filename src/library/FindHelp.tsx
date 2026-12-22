import { useAccount } from '@/account/account';
import { requestSignIn } from '@/account/signIn';
import './findHelp.css';

/**
 * "Can't find a design?" (D-223): the usual reasons a design is not where
 * someone looks, in plain words, each with the way to it. For Home when a
 * list is empty, and for the designs library and the Bin when a list or a
 * search comes up empty.
 *
 * - It may be in the Bin, kept there for 30 days.
 * - A teammate may have shared it: it is in Shared, not among your own.
 * - It may be on another device and not backed up yet.
 * - You may be signed in with another account: says which account is signed
 *   in (the name and email the account menu already shows, nothing new).
 *
 * A disclosure (`<details>`), folded unless `open`: a quiet line that never
 * pushes the list aside. Nothing about it is counted or sent anywhere.
 */

/** Where each reason leads. The designs library's views (D-214's plan). */
export const FIND_HELP_LINKS = {
  bin: '/designs?view=bin',
  shared: '/designs?view=shared',
  home: '/home',
} as const;

/** The Bin's own reason: a design deleted 30 days ago or more has gone for good. */
export const BIN_DAYS = 30;

export type FindHelpPlace = 'home' | 'library' | 'search' | 'bin' | 'shared';

export type FindHelpProps = {
  /** Where it shows: a reason about the place itself is left out, and the Bin says what it keeps. */
  readonly place?: FindHelpPlace;
  /** Unfolded from the start, as after an empty search. */
  readonly open?: boolean;
  /** Extra classes for the outer element. */
  readonly className?: string;
};

export function FindHelp({ place = 'library', open = false, className = '' }: FindHelpProps): React.JSX.Element {
  const account = useAccount();
  const returnTo = typeof location === 'undefined' ? '/home' : `${location.pathname}${location.search}`;
  return (
    <details className={`fh ${className}`.trim()} open={open || undefined} data-find-help={place}>
      <summary className="fh-summary">Can’t find a design?</summary>
      <ul className="fh-list">
        {place === 'bin'
          ? (
            <li data-find-help-reason="bin-days">
              <strong>It may have been in the Bin for more than {String(BIN_DAYS)} days.</strong>
              {' '}After {String(BIN_DAYS)} days a deleted design is removed for good. A design file you saved, or a copy on another device, can still be opened.
            </li>
          )
          : (
            <li data-find-help-reason="bin">
              <strong>It may be in the Bin.</strong>
              {' '}Deleted designs stay there for {String(BIN_DAYS)} days, and you can put them back.
              {' '}<a href={FIND_HELP_LINKS.bin} className="fh-link">Open the Bin</a>
            </li>
          )}
        {place !== 'shared' && (
          <li data-find-help-reason="shared">
            <strong>A teammate may have shared it.</strong>
            {' '}Designs shared with your team are in Shared, not among your own designs.
            {' '}<a href={FIND_HELP_LINKS.shared} className="fh-link">Open Shared</a>
          </li>
        )}
        <li data-find-help-reason="device">
          <strong>It may be on another device.</strong>
          {' '}A design made on another phone or computer shows here once it is backed up to your account. On that device, sign in with the same account and choose Back up now on Home.
        </li>
        <li data-find-help-reason="account">
          {account.status === 'signed-in' && (
            <>
              <strong>You may have used another account.</strong>
              {' '}You’re signed in as <span className="fh-who" data-find-help-account>{account.account.name !== '' ? `${account.account.name} (${account.account.email})` : account.account.email}</span>.
              {' '}If you have another account, sign out from the account menu, then sign in with that one.
            </>
          )}
          {account.status === 'signed-out' && (
            <>
              <strong>You’re not signed in.</strong>
              {' '}Designs saved to your account show once you sign in.
              {' '}<button type="button" className="fh-link" data-find-help-sign-in onClick={() => { void requestSignIn({ returnTo }); }}>Sign in</button>
            </>
          )}
          {account.status === 'checking' && <><strong>You may have used another account.</strong> Checking who is signed in…</>}
        </li>
      </ul>
    </details>
  );
}
