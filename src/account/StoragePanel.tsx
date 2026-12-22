import { useEffect, useId, useRef, useState } from 'react';
import { isOffline } from '@/cloud/api';
import { fetchStorageReport } from '@/cloud/storageApi';
import { formatBytes, longDate, usedPercent, type StorageReport, type StorageRisk, type StoredDesign } from '@/cloud/storage';
import { designHref } from '@/home/designs';

/**
 * The account page's Storage panel (D-223): how much of the allowance is
 * used, the largest designs, and, when a trial or paid plan is ending or has
 * ended with more stored than Free keeps, which designs would be removed from
 * the account and when, with what to do about it. Read-only: it changes
 * nothing, and nothing about it is counted or sent anywhere.
 *
 * Its address is `/account#storage`, which Home's notice links to.
 */

export const STORAGE_ANCHOR = 'storage';

type State =
  | { readonly state: 'waiting' }
  | { readonly state: 'ready'; readonly report: StorageReport }
  | { readonly state: 'away' }
  | { readonly state: 'off' }
  | { readonly state: 'failed' };

export function StoragePanel(): React.JSX.Element {
  const id = useId();
  const [state, setState] = useState<State>({ state: 'waiting' });
  const heading = useRef<HTMLHeadingElement>(null);
  const load = (): void => {
    setState({ state: 'waiting' });
    void fetchStorageReport().then((result) => {
      if (result.ok) setState({ state: 'ready', report: result.data });
      else if (isOffline(result)) setState({ state: 'away' });
      else if (result.code === 'CLOUD_UNAVAILABLE') setState({ state: 'off' });
      else setState({ state: 'failed' });
    });
  };
  useEffect(load, []);
  // Arriving from Home's notice: once the panel has its answer, bring it into view.
  const ready = state.state === 'ready';
  useEffect(() => {
    if (!ready || location.hash !== `#${STORAGE_ANCHOR}`) return;
    heading.current?.scrollIntoView({ block: 'start' });
    heading.current?.focus({ preventScroll: true });
  }, [ready]);

  return (
    <section id={STORAGE_ANCHOR} className="of-card pf-storage" aria-labelledby={`${id}-title`} aria-busy={state.state === 'waiting'} data-storage-panel>
      <h2 id={`${id}-title`} ref={heading} tabIndex={-1} className="of-legend">Storage</h2>
      {state.state === 'waiting' && <p className="of-hint" role="status">Loading…</p>}
      {state.state === 'away' && <p className="of-hint" data-storage-away>You’re not connected. Your storage will show once you’re connected again.</p>}
      {state.state === 'off' && <p className="of-hint" data-storage-off>Saving to your account is not switched on yet. Your designs are saved on this device.</p>}
      {state.state === 'failed' && (
        <p className="of-hint" data-storage-failed>
          Your storage could not be loaded. <button type="button" className="pf-link" onClick={load}>Try again</button>
        </p>
      )}
      {state.state === 'ready' && <Report report={state.report} />}
    </section>
  );
}

function Report({ report }: { readonly report: StorageReport }): React.JSX.Element {
  const percent = usedPercent(report.usedBytes, report.limitBytes);
  const over = report.usedBytes > report.limitBytes;
  return (
    <>
      <p className="pf-storage-figure" data-storage-used>
        <strong>{formatBytes(report.usedBytes)}</strong> of {formatBytes(report.limitBytes)} used
        <span className="pf-storage-percent"> ({String(percent)}%)</span>
      </p>
      <div className={`pf-bar${over ? ' pf-bar--over' : ''}`} aria-hidden>
        <span className="pf-bar-fill" style={{ width: `${String(percent)}%` }} />
      </div>
      {report.sharedAllowance && (
        <p className="of-hint" data-storage-shared>Your team shares this allowance. Your own designs use {formatBytes(report.ownBytes)} of it.</p>
      )}
      {over && report.risk === null && (
        <p className="of-hint" data-storage-over>You have more stored than your plan allows, so new photos, videos and sounds cannot be added. Delete designs you no longer need, or choose a plan with more room.</p>
      )}
      <p className="of-hint">A design’s size counts every version kept and the photos, videos and sounds only it uses.</p>
      {report.risk !== null && <Risk risk={report.risk} />}
      <Largest designs={report.largest} total={report.designCount} />
    </>
  );
}

const shortDate = (ms: number): string => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function DesignRows({ designs, marker }: { readonly designs: readonly StoredDesign[]; readonly marker: string }): React.JSX.Element {
  return (
    <ol className="pf-designs">
      {designs.map((design) => (
        <li key={design.id} className="pf-design" data-storage-design={design.id} data-storage-list={marker}>
          <a href={designHref(design.id)} className="pf-design-name">{design.name}</a>
          <span className="pf-design-meta">
            <span>{formatBytes(design.bytes)}</span>
            <span aria-hidden> · </span><span className="sr-only">, </span>
            <span>edited {shortDate(design.updatedAt)}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Largest({ designs, total }: { readonly designs: readonly StoredDesign[]; readonly total: number }): React.JSX.Element {
  const id = useId();
  return (
    <div className="pf-storage-part" data-storage-largest>
      <h3 id={id} className="pf-storage-h3">Largest designs</h3>
      {designs.length === 0
        ? <p className="of-hint" data-storage-none>Nothing is stored in your account yet. Designs you back up show here.</p>
        : (
          <>
            <DesignRows designs={designs} marker="large" />
            {total > designs.length && <p className="of-hint">The {String(designs.length)} largest of your {String(total)} designs.</p>}
          </>
        )}
    </div>
  );
}

function whose(risk: StorageRisk): string {
  return risk.kind === 'trial' ? 'Your Pro trial' : 'Your plan';
}

function Risk({ risk }: { readonly risk: StorageRisk }): React.JSX.Element {
  const id = useId();
  const count = risk.designs.length;
  const these = count === 1 ? 'This design does' : `These ${String(count)} designs do`;
  const renew = risk.kind === 'trial'
    ? { href: '/order?plan=pro&billing=monthly', words: 'Order Pro' }
    : { href: '/pricing', words: 'Renew your plan' };
  return (
    <div className="pf-storage-part pf-risk" role="region" aria-labelledby={id} data-storage-risk={risk.ended ? 'ended' : 'ending'}>
      <h3 id={id} className="pf-storage-h3">Designs that don’t fit in Free</h3>
      <p>
        {whose(risk)} {risk.ended ? 'ended' : 'ends'} on {longDate(risk.endsAt)}.
        {' '}{risk.ended ? 'Your account is now on Free' : 'Unless it is renewed, your account goes back to Free'}, which keeps {formatBytes(risk.keepBytes)}.
        {' '}{these} not fit ({formatBytes(risk.bytes)}), and {risk.ended ? 'will be' : 'would be'} removed from your account on <strong data-storage-trim-date>{longDate(risk.trimAt)}</strong>.
      </p>
      <p className="of-hint">Your most recently edited designs are kept first. Copies on your devices are not touched.</p>
      <DesignRows designs={risk.designs} marker="at-risk" />
      <h4 className="pf-storage-h4">To keep them</h4>
      <ul className="pf-steps">
        <li><a href={renew.href} data-storage-renew>{renew.words}</a>, and everything stays in your account.</li>
        <li>Or save a design file of each one you want to keep: open the design, then choose Save design file from its menu.</li>
        <li>Or delete designs you no longer need. Once what is stored fits in {formatBytes(risk.keepBytes)}, nothing is removed.</li>
      </ul>
    </div>
  );
}
