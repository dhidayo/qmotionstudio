import { useEffect, useState } from 'react';
import { fetchStorageReport } from '@/cloud/storageApi';
import { formatBytes, longDate, type StorageRisk } from '@/cloud/storage';
import { restStorageNotice, showStorageNotice, storageNoticeResting } from './storageNotice';

/**
 * Home's notice when a trial or paid plan is ending, or has ended, with more
 * stored than Free keeps (D-223). Calm and short: how many designs, when,
 * and the way to the account page's Storage panel, which lists them and
 * says what to do. Shown only when something is at risk; "Not now" puts it
 * away for a day.
 */
export function StorageRiskNotice({ signedIn }: { readonly signedIn: boolean }): React.JSX.Element | null {
  const [risk, setRisk] = useState<StorageRisk | null>(null);
  const [resting, setResting] = useState(() => storageNoticeResting(Date.now()));
  useEffect(() => {
    if (!signedIn || resting) return undefined;
    let alive = true;
    void fetchStorageReport().then((result) => {
      // Offline, signed out or not switched on: nothing to say, so nothing shows.
      if (alive && result.ok) setRisk(result.data.risk);
    });
    return () => { alive = false; };
  }, [signedIn, resting]);
  if (!signedIn || risk === null || !showStorageNotice(risk, resting)) return null;

  const count = risk.designs.length;
  const designs = count === 1 ? '1 design' : `${String(count)} designs`;
  const what = risk.kind === 'trial' ? 'Your Pro trial' : 'Your plan';
  const renew = risk.kind === 'trial'
    ? { href: '/order?plan=pro&billing=monthly', words: 'Order Pro' }
    : { href: '/pricing', words: 'Renew your plan' };
  return (
    <section className="hm-notice" aria-labelledby="hm-storage-title" data-home-notice="storage">
      <div className="hm-notice-words">
        <h2 id="hm-storage-title" className="hm-notice-title">
          {risk.ended ? `${what} has ended` : `${what} ends on ${longDate(risk.endsAt)}`}
        </h2>
        <p data-home-storage-risk={count}>
          {designs} in your account {count === 1 ? 'doesn’t' : 'don’t'} fit in Free’s {formatBytes(risk.keepBytes)}
          {' '}and {risk.ended ? 'will be' : 'would be'} removed from your account on {longDate(risk.trimAt)}.
        </p>
        <p className="hm-notice-line">Copies on your devices are not touched. You can renew, save design files, or delete designs you no longer need.</p>
      </div>
      <div className="hm-notice-actions">
        <a href="/account#storage" className="ui-btn ui-btn--primary lp-cta" data-home-storage-see>See which designs</a>
        <a href={renew.href} className="ui-btn ui-btn--secondary lp-cta" data-home-storage-renew>{renew.words}</a>
        <button
          type="button"
          className="ui-btn ui-btn--quiet hm-dismiss"
          data-home-storage-dismiss
          onClick={() => { restStorageNotice(Date.now()); setResting(true); }}
        >
          Not now
        </button>
      </div>
    </section>
  );
}
