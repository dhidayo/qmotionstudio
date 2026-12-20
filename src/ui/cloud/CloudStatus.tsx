import { useCloudAccount, useCloudStatus } from '@/cloud/sync';
import type { CloudSyncState } from '@/cloud/syncQueue';

/**
 * Where cloud save has got to (D-195), beside the device's own save state.
 *
 * Shown only while signed in: signed out, the studio looks exactly as it did.
 * The words carry the meaning and the cloud only decorates, so colour is
 * never the only signal; a change is announced politely to a screen reader.
 */

const WORDS: Readonly<Record<Exclude<CloudSyncState, 'idle'>, string>> = {
  saving: 'Saving…',
  saved: 'Saved to your account',
  offline: 'Offline, will sync',
  full: 'Account storage full',
  failed: 'Not synced yet, will retry',
};

/** The phone's bar has room for a word under the project's name; the cloud beside it says where. */
const SHORT: Readonly<Record<Exclude<CloudSyncState, 'idle'>, string>> = {
  saving: 'Saving…',
  saved: 'Saved',
  offline: 'Offline',
  full: 'Storage full',
  failed: 'Will retry',
};

export function cloudWords(state: CloudSyncState): string | null {
  return state === 'idle' ? null : WORDS[state];
}

function CloudGlyph({ crossed }: { crossed: boolean }): React.JSX.Element {
  return (
    <svg aria-hidden width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d="M7 18.5h10.2a4.3 4.3 0 0 0 .6-8.56A6 6 0 0 0 6.3 11.2 3.7 3.7 0 0 0 7 18.5Z" />
      {crossed && <path d="M4 4l16 16" />}
    </svg>
  );
}

/** The computer's bar: a short line with the cloud, after "Saved". */
export function CloudBadge({ phone = false }: { phone?: boolean }): React.JSX.Element | null {
  const account = useCloudAccount();
  const state = useCloudStatus();
  if (account === null) return null;
  const words = cloudWords(state);
  const warn = state === 'full' || state === 'failed';
  return (
    <span
      data-cloud-state={state}
      title={words ?? undefined}
      className={`flex min-w-0 items-center gap-1 ${phone ? 'text-[11px] leading-tight' : 'text-[11px]'}`}
      style={{ color: warn ? 'var(--c-danger)' : 'var(--c-ink-muted)' }}
    >
      {words !== null && <CloudGlyph crossed={state === 'offline'} />}
      {/* Polite and atomic: "Saved to your account" is read once it is true, not each letter of the change. */}
      <span role="status" aria-live="polite" aria-atomic="true" className="truncate">
        {state === 'idle'
          ? ''
          : phone
            ? <><span aria-hidden>{SHORT[state]}</span><span className="sr-only">{words}</span></>
            // On a computer the short word until the bar has room for the whole line (D-218); the full line is still what is read out.
            : <><span aria-hidden className="2xl:hidden">{SHORT[state]}</span><span className="max-2xl:sr-only">{words}</span></>}
      </span>
    </span>
  );
}
