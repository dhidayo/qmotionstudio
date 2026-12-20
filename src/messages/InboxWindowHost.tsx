import { lazy, Suspense } from 'react';
import type { Account } from '@/account/account';
import { closeInbox, useInboxWindowHost } from './inboxWindowState';

// Its own chunk: the Inbox and its styles load the first time someone opens it.
const InboxWindow = lazy(() => import('./InboxWindow'));

/**
 * Where the Inbox window is drawn (D-218): beside the account button, in the
 * studio and on every page of the site, so Messages opens it in place.
 * `leave` is how a link in it leaves the page: the studio saves the design first.
 */
export function InboxWindowHost({ account, leave }: {
  readonly account: Account;
  readonly leave?: ((url: string) => void) | undefined;
}): React.JSX.Element | null {
  const start = useInboxWindowHost();
  if (start === null || account.plan !== 'team') return null;
  return (
    <Suspense fallback={null}>
      <InboxWindow account={account} start={start} leave={leave} onClose={closeInbox} />
    </Suspense>
  );
}
