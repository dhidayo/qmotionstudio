import { useEffect } from 'react';
import { BRAND } from '@/brand';
import { useAccount } from '@/account/account';
import { requestSignIn } from '@/account/signIn';
import { AppShell } from '@/shell/AppShell';
import '@/landing/pricing/pricing.css';
import { Inbox } from './Inbox';

/**
 * `/inbox` (D-206): the Inbox as a page of the site, for a link from an email
 * or a notice, and for anyone who wants it in a tab of its own. Pressing
 * Messages in the studio or on Home opens the same Inbox in a window instead
 * (D-218).
 */
export function InboxPage(): React.JSX.Element {
  useEffect(() => { document.title = `Inbox · ${BRAND.name}`; }, []);
  const state = useAccount();
  return (
    // Inside the app shell (D-229).
    <AppShell page="inbox">
      {/* Compact, like a phone's messages (D-234): a small heading, then the conversations fill the screen. */}
      <div className="pr" data-inbox-page>
        <section className="lp-wrap of ib-page" aria-labelledby="inbox-title">
          <h1 id="inbox-title" className="ib-page-title">Inbox</h1>
          {state.status === 'checking' && <p className="of-note" role="status">Loading…</p>}
          {state.status === 'signed-out' && (
            <>
              <p className="lp-lede">Sign in to read your team’s messages.</p>
              <button type="button" className="ui-btn ui-btn--primary lp-cta" data-inbox-sign-in onClick={() => { void requestSignIn({ returnTo: '/inbox' }); }}>
                Sign in
              </button>
            </>
          )}
          {state.status === 'signed-in' && <Inbox account={state.account} />}
        </section>
      </div>
    </AppShell>
  );
}
