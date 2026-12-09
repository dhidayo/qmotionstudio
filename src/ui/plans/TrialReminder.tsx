import { useState, useSyncExternalStore } from 'react';
import { dismissNotice, getTrialStatus, noticeDismissed, subscribeTrialStatus } from '@/plans/trialNotice';
import { useLayout } from '@/ui/shell/useLayout';

/**
 * The trial's day-5 notice in the studio (D-188): "Your Pro trial ends in two
 * days", the day, what happens then, and a way to order Pro. The same words
 * go by email on day 5 (server/plans/emails.ts).
 *
 * Shown from day 5 until the trial ends, until "Not now", which holds for
 * this trial. It sits under the top bar, clear of the picture's controls, and
 * is a labelled region with a status line, so a screen reader hears it once
 * without being interrupted.
 */
export function TrialReminder(): React.JSX.Element | null {
  const status = useSyncExternalStore(subscribeTrialStatus, getTrialStatus, getTrialStatus);
  const phone = useLayout() === 'phone';
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);

  if (status?.state !== 'active' || !status.reminderDue) return null;
  if (dismissedAt === status.endsAt || noticeDismissed(status.endsAt)) return null;

  const day = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(status.endsAt);
  const left = status.daysLeft === 1 ? 'tomorrow' : `in ${status.daysLeft} days`;

  return (
    <section
      aria-label="Your Pro trial"
      data-trial-reminder
      className="glass fixed left-1/2 z-[55] w-[min(440px,calc(100vw-24px))] -translate-x-1/2 rounded-xl border border-edge p-3.5 text-[13px] leading-snug text-ink shadow-lg"
      style={{ top: phone ? 'calc(env(safe-area-inset-top, 0px) + 60px)' : 'calc(var(--h-topbar) + 8px)' }}
    >
      <p role="status" className="m-0">
        <strong className="text-pro">Your Pro trial ends {left}</strong>, on {day}. After that your account goes back to Free by
        itself, and nothing is charged.
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          className={`ui-btn ui-btn--secondary ui-btn--sm ${phone ? 'min-h-11' : ''}`}
          onClick={() => { dismissNotice(status.endsAt); setDismissedAt(status.endsAt); }}
        >
          Not now
        </button>
        <a
          href="/order?plan=pro&billing=monthly&from=trial"
          target="_blank"
          rel="noopener"
          data-trial-order
          className={`ui-btn ui-btn--primary ui-btn--sm no-underline ${phone ? 'min-h-11' : ''}`}
        >
          Order Pro<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>
    </section>
  );
}
