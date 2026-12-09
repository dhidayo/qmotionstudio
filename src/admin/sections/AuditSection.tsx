import { useCallback, useEffect, useId, useState } from 'react';
import type { AuditRecord } from '../../../server/audit';
import { adminGet } from '../api';
import { ACTION_GROUPS, actionName, changes, formatDayTime } from '../format';
import { Loading, PageTitle, Problem } from '../ui';

type Filter = { readonly action: string; readonly actor: string; readonly target: string; readonly from: string; readonly to: string };
type Page = { readonly entries: AuditRecord[]; readonly more: boolean; readonly page: number };

const EMPTY: Filter = { action: '', actor: '', target: '', from: '', to: '' };

/** A filter from the hash: "#audit?target=abc". */
function filterFromHash(): Filter {
  const query = location.hash.split('?')[1] ?? '';
  const p = new URLSearchParams(query);
  return { action: p.get('action') ?? '', actor: p.get('actor') ?? '', target: p.get('target') ?? '', from: p.get('from') ?? '', to: p.get('to') ?? '' };
}

function queryFor(f: Filter, page: number): string {
  const p = new URLSearchParams();
  if (f.action !== '') p.set('action', f.action);
  if (f.actor.trim() !== '') p.set('actor', f.actor.trim());
  if (f.target.trim() !== '') p.set('target', f.target.trim());
  // Whole days in UTC: from the start of "from" to the end of "to".
  if (f.from !== '') p.set('from', String(Date.parse(`${f.from}T00:00:00Z`)));
  if (f.to !== '') p.set('to', String(Date.parse(`${f.to}T00:00:00Z`) + 86_400_000));
  p.set('page', String(page));
  return p.toString();
}

/** The audit log (D-189): every admin action, newest first, with before and after. */
export function AuditSection(): React.JSX.Element {
  const id = useId();
  const [draft, setDraft] = useState<Filter>(filterFromHash);
  const [filter, setFilter] = useState<Filter>(draft);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async (f: Filter, p: number) => {
    const result = await adminGet<Page>(`/audit?${queryFor(f, p)}`);
    if (result.ok) { setData(result.data); setProblem(null); } else setProblem(result.message);
  }, []);
  useEffect(() => { void load(filter, page); }, [load, filter, page]);

  const set = (patch: Partial<Filter>): void => { setDraft((d) => ({ ...d, ...patch })); };
  const filtered = JSON.stringify(filter) !== JSON.stringify(EMPTY);

  return (
    <>
      <PageTitle lede="Who did what, to which account or setting, and when. Entries cannot be changed or deleted here.">Audit log</PageTitle>
      <form
        className="adm-panel"
        aria-label="Filter the log"
        data-audit-filter
        onSubmit={(event) => { event.preventDefault(); setPage(1); setFilter(draft); }}
      >
        <div className="adm-fields">
          <label className="adm-field" htmlFor={`${id}-action`}>
            <span>What</span>
            <select id={`${id}-action`} className="ui-field" value={draft.action} onChange={(e) => { set({ action: e.target.value }); }} data-filter="action">
              {ACTION_GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
            </select>
          </label>
          <label className="adm-field" htmlFor={`${id}-actor`}>
            <span>Who did it</span>
            <input id={`${id}-actor`} className="ui-field" value={draft.actor} onChange={(e) => { set({ actor: e.target.value }); }} placeholder="Email or id" autoComplete="off" data-filter="actor" />
          </label>
          <label className="adm-field" htmlFor={`${id}-target`}>
            <span>To which account</span>
            <input id={`${id}-target`} className="ui-field" value={draft.target} onChange={(e) => { set({ target: e.target.value }); }} placeholder="Email or id" autoComplete="off" data-filter="target" />
          </label>
          <label className="adm-field" htmlFor={`${id}-from`}>
            <span>From</span>
            <input id={`${id}-from`} className="ui-field" type="date" value={draft.from} onChange={(e) => { set({ from: e.target.value }); }} />
          </label>
          <label className="adm-field" htmlFor={`${id}-to`}>
            <span>To</span>
            <input id={`${id}-to`} className="ui-field" type="date" value={draft.to} onChange={(e) => { set({ to: e.target.value }); }} />
          </label>
        </div>
        <div className="adm-actions mt-3">
          <button type="submit" className="ui-btn ui-btn--primary">Filter</button>
          {filtered && <button type="button" className="ui-btn ui-btn--quiet" onClick={() => { setDraft(EMPTY); setFilter(EMPTY); setPage(1); }}>Show everything</button>}
        </div>
      </form>

      {problem !== null && <Problem text={problem} />}
      {data === null && problem === null && <Loading />}
      {data !== null && data.entries.length === 0 && <p className="adm-note" role="status">Nothing matches.</p>}
      {data !== null && data.entries.length > 0 && (
        <div className="adm-table-wrap">
          <table className="adm-table adm-table--cards" data-audit-list>
            <caption className="sr-only">Audit log, newest first</caption>
            <thead>
              <tr><th scope="col">When</th><th scope="col">What</th><th scope="col">Who</th><th scope="col">To</th><th scope="col">Change</th></tr>
            </thead>
            <tbody>
              {data.entries.map((e) => {
                const diff = changes(e.before, e.after);
                const detail = e.detail === null ? [] : Object.entries(e.detail).filter(([k]) => k !== 'ip');
                return (
                  <tr key={e.id} data-audit-row={e.action}>
                    <td data-label="When">{formatDayTime(e.at)}</td>
                    <td data-label="What">{actionName(e.action)}</td>
                    <td data-label="Who">{e.actorEmail ?? (e.actorId === null ? 'The system' : 'A deleted account')}</td>
                    <td data-label="To">
                      {e.targetType === 'user'
                        ? (e.targetEmail !== null && e.targetId !== null ? <a href={`#users/${encodeURIComponent(e.targetId)}`}>{e.targetEmail}</a> : 'A deleted account')
                        : (e.targetType ?? '—')}
                    </td>
                    <td data-label="Change">
                      {diff.length === 0 && detail.length === 0 && '—'}
                      {diff.length > 0 && (
                        <ul className="adm-diff">
                          {diff.map((c) => (
                            <li key={c.key}><span className="text-ink-muted">{c.key}:</span> {e.before === null ? '' : <><del>{c.before}</del> → </>}<ins>{c.after === '' ? 'gone' : c.after}</ins></li>
                          ))}
                        </ul>
                      )}
                      {detail.length > 0 && <div className="text-ink-muted">{detail.map(([k, v]) => `${k}: ${String(v)}`).join(', ')}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data !== null && (page > 1 || data.more) && (
        <nav className="adm-pager" aria-label="Pages of the log">
          <button type="button" className="ui-btn ui-btn--secondary" disabled={page <= 1} onClick={() => { setPage((p) => p - 1); }}>Newer</button>
          <span>Page {page}</span>
          <button type="button" className="ui-btn ui-btn--secondary" disabled={!data.more} onClick={() => { setPage((p) => p + 1); }}>Older</button>
        </nav>
      )}
    </>
  );
}
