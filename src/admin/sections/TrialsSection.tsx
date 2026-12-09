import { useCallback, useEffect, useState } from 'react';
import type { TrialListing } from '../../../server/plans';
import { TRIAL_DAYS, TRIAL_REMINDER_AFTER_DAYS, TRIAL_GRACE_DAYS, GRACE_WARNING_DAYS, lapsedSchedule } from '@/plans/trial';
import { adminGet } from '../api';
import { formatDay, formatDayTime } from '../format';
import { Loading, PageTitle, Problem } from '../ui';

type State = 'active' | 'ended' | 'all';
type Page = { readonly trials: TrialListing[]; readonly more: boolean; readonly page: number; readonly state: State };

const FILTERS: readonly { readonly value: State; readonly label: string }[] = [
  { value: 'active', label: 'On trial now' },
  { value: 'ended', label: 'Ended' },
  { value: 'all', label: 'All' },
];

/** Where an ended trial's files stand under the owner's 30-day rule. */
function filesWords(t: TrialListing): string {
  if (t.state === 'active') return '—';
  if (t.settledAt === null) return 'Checked at the next daily run';
  if (t.readOnlyUntil === null) return 'Within 1 GB: nothing to do';
  if (t.graceOutcome === 'deleted') return `Copies over 1 GB deleted ${formatDay(t.graceClosedAt)}`;
  if (t.graceOutcome === 'upgraded') return 'Upgraded: nothing deleted';
  if (t.graceOutcome === 'account-gone') return 'Account deleted';
  const s = lapsedSchedule(t.endsAt);
  const sent = [t.graceWarned7At !== null ? '7-day email sent' : null, t.graceWarned1At !== null ? '1-day email sent' : null].filter(Boolean).join(', ');
  return `Readable until ${formatDay(s.readableUntil)}${sent === '' ? '' : `; ${sent}`}`;
}

/** Trials (D-189): who is on one, when it ends, the reminder, and the lapsed-files schedule. */
export function TrialsSection(): React.JSX.Element {
  const [state, setState] = useState<State>('active');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async (s: State, p: number) => {
    const result = await adminGet<Page>(`/trials?state=${s}&page=${String(p)}`);
    if (result.ok) { setData(result.data); setProblem(null); } else setProblem(result.message);
  }, []);
  useEffect(() => { void load(state, page); }, [load, state, page]);

  return (
    <>
      <PageTitle lede={`A trial gives Pro for ${String(TRIAL_DAYS)} days, once an account. A reminder goes ${String(TRIAL_DAYS - TRIAL_REMINDER_AFTER_DAYS)} days before it ends.`}>Trials</PageTitle>

      <section className="adm-panel" aria-labelledby="adm-lapsed">
        <h2 id="adm-lapsed" className="adm-h2">When a trial ends with more than 1 GB online</h2>
        <ol className="adm-steps" data-lapsed-rule>
          <li>The account goes back to Free. Files stay readable online for {TRIAL_GRACE_DAYS} days; new uploads wait until it is under 1 GB.</li>
          <li>Emails go {GRACE_WARNING_DAYS[0]} days and {GRACE_WARNING_DAYS[1]} day before the {TRIAL_GRACE_DAYS} days end.</li>
          <li>Then the online copies above 1 GB are deleted. Projects on a device are never touched. Upgrading before then keeps everything.</li>
        </ol>
        <p className="adm-note">Online storage arrives in phase 2. Until then the deletion step does nothing, and the daily job only records it.</p>
      </section>

      <div className="ui-seg adm-seg mb-4" role="group" aria-label="Which trials">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            aria-pressed={state === f.value}
            className="ui-seg-opt"
            onClick={() => { setState(f.value); setPage(1); }}
          >{f.label}</button>
        ))}
      </div>

      {problem !== null && <Problem text={problem} />}
      {data === null && problem === null && <Loading />}
      {data !== null && (data.trials.length === 0
        ? <p className="adm-note" role="status">{state === 'active' ? 'Nobody is on a trial now.' : 'No trials here.'}</p>
        : (
          <div className="adm-table-wrap">
            <table className="adm-table adm-table--cards" data-trial-list>
              <caption className="sr-only">Trials, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Account</th>
                  <th scope="col">Started</th>
                  <th scope="col">Ends</th>
                  <th scope="col">Reminder sent</th>
                  <th scope="col">Files over 1 GB</th>
                </tr>
              </thead>
              <tbody>
                {data.trials.map((t) => (
                  <tr key={t.userId} data-trial-row={t.email ?? t.userId}>
                    <td data-label="Account">
                      {t.email === null ? <span className="text-ink-muted">Account deleted</span> : <a href={`#users/${encodeURIComponent(t.userId)}`}>{t.email}</a>}
                    </td>
                    <td data-label="Started">{formatDay(t.startedAt)}</td>
                    <td data-label="Ends">{t.state === 'active' ? formatDayTime(t.endsAt) : `Ended ${formatDay(t.endsAt)}`}</td>
                    <td data-label="Reminder sent">{formatDay(t.reminderSentAt, 'Not yet')}</td>
                    <td data-label="Files over 1 GB">{filesWords(t)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      {data !== null && (page > 1 || data.more) && (
        <nav className="adm-pager" aria-label="Pages of trials">
          <button type="button" className="ui-btn ui-btn--secondary" disabled={page <= 1} onClick={() => { setPage((p) => p - 1); }}>Previous</button>
          <span>Page {page}</span>
          <button type="button" className="ui-btn ui-btn--secondary" disabled={!data.more} onClick={() => { setPage((p) => p + 1); }}>Next</button>
        </nav>
      )}
    </>
  );
}
