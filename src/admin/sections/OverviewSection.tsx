import { useCallback, useEffect, useState } from 'react';
import type { Overview } from '../../../server/adminData';
import { adminGet } from '../api';
import { count, formatDayTime } from '../format';
import { Loading, PageTitle, Problem } from '../ui';

/** Overview (D-189): who is on which plan, on trial, new, and trials ending soon. */
export function OverviewSection(): React.JSX.Element {
  const [data, setData] = useState<{ overview: Overview; at: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await adminGet<{ overview: Overview; at: number }>('/overview');
    if (result.ok) { setData(result.data); setProblem(null); } else setProblem(result.message);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const o = data?.overview;
  const stats: { label: string; value: number; key: string }[] = o ? [
    { key: 'users', label: 'Accounts', value: o.users },
    { key: 'free', label: 'On Free', value: o.byPlan.free },
    { key: 'pro', label: 'On Pro', value: o.byPlan.pro },
    { key: 'team', label: 'On Team', value: o.byPlan.team },
    { key: 'trial', label: 'On a Pro trial', value: o.onTrial },
    { key: 'new7', label: 'New in the last 7 days', value: o.newLast7Days },
    { key: 'new30', label: 'New in the last 30 days', value: o.newLast30Days },
    { key: 'ending', label: 'Trials ending this week', value: o.trialsEndingThisWeek },
    { key: 'suspended', label: 'Suspended', value: o.suspended },
  ] : [];

  return (
    <>
      <PageTitle lede="Accounts by the plan in force now. A Free account on a trial counts as Free, and again under On a Pro trial.">Overview</PageTitle>
      {problem !== null && <Problem text={problem} />}
      {o === undefined && problem === null && <Loading />}
      {o !== undefined && (
        <>
          <ul className="adm-stats" aria-label="Accounts at a glance">
            {stats.map((s) => (
              <li key={s.key} className="adm-stat" data-stat={s.key}>
                <p className="adm-stat-label">{s.label}</p>
                <p className="adm-stat-value">{count(s.value)}</p>
              </li>
            ))}
          </ul>
          <div className="adm-actions">
            <p className="adm-note m-0">As of {formatDayTime(data?.at)}.</p>
            <button type="button" className="ui-btn ui-btn--secondary" onClick={() => { void load(); }}>Refresh</button>
            <a href="#trials" className="ui-btn ui-btn--quiet">See trials</a>
          </div>
        </>
      )}
    </>
  );
}
