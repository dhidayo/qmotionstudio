import { useCallback, useEffect, useId, useState } from 'react';
import type { UserRow } from '../../../server/adminData';
import { adminGet } from '../api';
import { PLAN_NAMES, count, formatDay, formatDayTime } from '../format';
import { Loading, PageTitle, Problem } from '../ui';

type Page = { readonly users: UserRow[]; readonly total: number; readonly page: number; readonly pageSize: number };

/** A plan as a tag: "Pro", "Team of 10", "Free". */
export function PlanTag({ user }: { readonly user: UserRow }): React.JSX.Element {
  const name = user.plan === 'team' && user.planSeats !== null ? `Team of ${String(user.planSeats)}` : PLAN_NAMES[user.plan];
  return <span className="adm-tag" data-tone={user.plan === 'free' ? undefined : 'pro'}>{name}</span>;
}

export function trialWords(user: UserRow): string {
  if (user.trial === 'active') return `On trial, ends ${formatDay(user.trialEndsAt)}`;
  if (user.trial === 'ended') return `Ended ${formatDay(user.trialEndsAt)}`;
  return 'None';
}

/** Users (D-189): search by email or name, a page at a time, newest first. */
export function UsersSection(): React.JSX.Element {
  const searchId = useId();
  const [query, setQuery] = useState(() => {
    try { return sessionStorage.getItem('adm.q') ?? ''; } catch { return ''; }
  });
  const [asked, setAsked] = useState(query);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async (q: string, p: number) => {
    const result = await adminGet<Page>(`/users?q=${encodeURIComponent(q)}&page=${String(p)}`);
    if (result.ok) { setData(result.data); setProblem(null); } else setProblem(result.message);
  }, []);
  useEffect(() => { void load(asked, page); }, [load, asked, page]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <PageTitle lede="Search by email or name. Open an account to change its plan or trial, suspend it, sign it out or delete it.">Users</PageTitle>
      <form
        role="search"
        className="adm-row mb-4"
        onSubmit={(event) => {
          event.preventDefault();
          try { sessionStorage.setItem('adm.q', query); } catch { /* remembered for this visit only */ }
          setPage(1);
          setAsked(query.trim());
        }}
      >
        <label className="adm-field grow" htmlFor={searchId} style={{ minWidth: 220 }}>
          <span>Email or name</span>
          <input id={searchId} type="search" className="ui-field" value={query} onChange={(e) => { setQuery(e.target.value); }} autoComplete="off" data-user-search />
        </label>
        <button type="submit" className="ui-btn ui-btn--primary">Search accounts</button>
      </form>
      {problem !== null && <Problem text={problem} />}
      {data === null && problem === null && <Loading />}
      {data !== null && (
        <>
          <p className="adm-note" role="status" data-user-count>
            {data.total === 0 ? 'No accounts match.' : `${count(data.total)} ${data.total === 1 ? 'account' : 'accounts'}${asked === '' ? '' : ` matching “${asked}”`}.`}
          </p>
          {data.users.length > 0 && (
            <div className="adm-table-wrap">
              <table className="adm-table adm-table--cards" data-user-list>
                <caption className="sr-only">Accounts, newest first</caption>
                <thead>
                  <tr>
                    <th scope="col">Email</th>
                    <th scope="col">Plan</th>
                    <th scope="col">Plan ends</th>
                    <th scope="col">Trial</th>
                    <th scope="col">Created</th>
                    <th scope="col">Last sign-in</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.users.map((u) => (
                    <tr key={u.id} data-user-row={u.email}>
                      <td data-label="Email">
                        <a href={`#users/${encodeURIComponent(u.id)}`}>{u.email}</a>
                        {u.name !== '' && <div className="text-ink-muted">{u.name}</div>}
                      </td>
                      <td data-label="Plan"><PlanTag user={u} /></td>
                      <td data-label="Plan ends">{u.plan === 'free' ? '—' : formatDay(u.planEndsAt, 'No end date')}</td>
                      <td data-label="Trial">{trialWords(u)}</td>
                      <td data-label="Created">{formatDay(u.createdAt)}</td>
                      <td data-label="Last sign-in">{formatDayTime(u.lastSignInAt, 'Not recorded')}</td>
                      <td data-label="Status">{u.banned ? <span className="adm-tag" data-tone="bad">Suspended</span> : 'Active'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {pages > 1 && (
            <nav className="adm-pager" aria-label="Pages of accounts">
              <button type="button" className="ui-btn ui-btn--secondary" disabled={page <= 1} onClick={() => { setPage((p) => p - 1); }}>Previous</button>
              <span>Page {page} of {pages}</span>
              <button type="button" className="ui-btn ui-btn--secondary" disabled={page >= pages} onClick={() => { setPage((p) => p + 1); }}>Next</button>
            </nav>
          )}
        </>
      )}
    </>
  );
}
