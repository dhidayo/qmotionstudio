import { useCallback, useEffect, useId, useState } from 'react';
import type { AdminAiServer } from '../../../server/adminApi';
import type { AiFeature } from '../../../server/ai/settings';
import type { AiAction, AiAllowanceOverrides } from '@/plans/aiAllowance';
import type { Plan } from '@/entitlements/plan';
import { adminChange, adminGet } from '../api';
import { count, formatDayTime } from '../format';
import { AdminDialog, Loading, PageTitle, Problem, Status, type Tone } from '../ui';

/**
 * AI (D-242): the platform admin switches the AI features and subtitles on or
 * off, sets what each use costs and each plan's credits a month, and sees
 * this month's credits used by plan. Counts only: no prompt and no person.
 *
 * The Worker's variables stay the master switch, so a feature runs only when
 * its variable is "1" and it is on here; the page says plainly when the
 * server has one off.
 */

type Bounds = { readonly min: number; readonly max: number };
type PlanUse = { readonly pools: number; readonly credits: number };

export type AiReport = {
  readonly server: AdminAiServer;
  readonly settings: { readonly features: Readonly<Record<AiFeature, boolean>>; readonly overrides: AiAllowanceOverrides };
  readonly updatedAt: number | null;
  readonly effective: {
    readonly features: Readonly<Record<AiFeature, boolean>>;
    readonly costs: Readonly<Record<AiAction, number>>;
    readonly monthly: Readonly<Record<Plan, number>>;
  };
  readonly defaults: { readonly costs: Readonly<Record<AiAction, number>>; readonly monthly: Readonly<Record<Plan, number>> };
  readonly bounds: { readonly costs: Readonly<Record<AiAction, Bounds>>; readonly monthly: Bounds };
  readonly use: { readonly month: string; readonly byPlan: Readonly<Record<Plan | 'gone', PlanUse>> };
};

type Said = { readonly text: string; readonly tone: Tone } | null;

export const FEATURE_ROWS: readonly { readonly id: AiFeature; readonly label: string; readonly hint: string }[] = [
  { id: 'design', label: 'Describe your design', hint: 'Three designs made from a description.' },
  { id: 'change', label: 'Change it by asking', hint: 'Changes the open design from a request.' },
  { id: 'caption', label: 'Write a caption', hint: 'Writes a caption for a design.' },
  { id: 'subtitles', label: 'Subtitles', hint: 'Writes out what is said in a video.' },
];

const COST_ROWS: readonly { readonly id: AiAction; readonly label: string; readonly unit: string }[] = [
  { id: 'design', label: 'Describe your design', unit: 'credits a use' },
  { id: 'change', label: 'Change it by asking', unit: 'credits a use' },
  { id: 'caption', label: 'Write a caption', unit: 'credits a use' },
  { id: 'subtitles', label: 'Subtitles', unit: 'credits a minute' },
];

const PLAN_ROWS: readonly { readonly id: Plan; readonly label: string; readonly unit: string }[] = [
  { id: 'free', label: 'Free', unit: 'credits a month' },
  { id: 'pro', label: 'Pro', unit: 'credits a month' },
  { id: 'team', label: 'Team', unit: 'credits a person a month' },
];

/**
 * Why the server is not running a feature, or null when it allows it. Names
 * only which setting is missing, never a value.
 */
export function serverNote(feature: AiFeature, server: AdminAiServer): string | null {
  if (feature === 'subtitles') {
    if (!server.subtitlesVariable) return 'Switched off on the server; ask your developer.';
    if (!server.subtitlesBinding) return 'Not set up on the server yet (no speech service); ask your developer.';
    return null;
  }
  if (!server.designVariable) return 'Switched off on the server; ask your developer.';
  if (!server.designKey) return 'Not set up on the server yet (no AI key); ask your developer.';
  return null;
}

/** A field's problem, as typed: a whole number within the bounds. The server checks again. */
export function numberProblem(text: string, bounds: Bounds): string | null {
  if (!/^\d+$/.test(text.trim())) return 'Use a whole number of credits.';
  const n = Number(text);
  if (n < bounds.min || n > bounds.max) return `Use ${count(bounds.min)} to ${count(bounds.max)} credits.`;
  return null;
}

/** "December 2026" for "2026-12". */
function monthName(month: string): string {
  const [y = '1970', m = '1'] = month.split('-');
  return new Date(Date.UTC(Number(y), Number(m) - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function AiSection(): React.JSX.Element {
  const [data, setData] = useState<AiReport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<Said>(null);

  const load = useCallback(async () => {
    const result = await adminGet<AiReport>('/ai');
    if (result.ok) { setData(result.data); setProblem(null); } else setProblem(result.message);
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <PageTitle lede="Switch the AI features on or off and set their credits. A feature runs only when the server allows it too. Every change is checked, and kept in the audit log.">AI</PageTitle>
      {problem !== null && <Problem text={problem} />}
      {data === null && problem === null && <Loading />}
      {data !== null && (
        <>
          <SettingsForm key={JSON.stringify(data.settings)} data={data} reload={load} said={said} setSaid={setSaid} />
          <MonthUse data={data} />
        </>
      )}
    </>
  );
}

function SettingsForm({ data, reload, said, setSaid }: {
  readonly data: AiReport;
  readonly reload: () => Promise<void>;
  readonly said: Said;
  readonly setSaid: (said: Said) => void;
}): React.JSX.Element {
  const id = useId();
  const [features, setFeatures] = useState<Record<AiFeature, boolean>>({ ...data.settings.features });
  const [costs, setCosts] = useState<Record<string, string>>(() => Object.fromEntries(COST_ROWS.map((r) => [r.id, String(data.effective.costs[r.id])])));
  const [monthly, setMonthly] = useState<Record<string, string>>(() => Object.fromEntries(PLAN_ROWS.map((r) => [r.id, String(data.effective.monthly[r.id])])));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  // What differs from what is stored: a number back at its default takes the setting away.
  const featureChanges: Partial<Record<AiFeature, boolean>> = {};
  for (const r of FEATURE_ROWS) if (features[r.id] !== data.settings.features[r.id]) featureChanges[r.id] = features[r.id];
  const fieldProblems: Record<string, string> = {};
  const costChanges: Record<string, number | null> = {};
  for (const r of COST_ROWS) {
    const text = costs[r.id] ?? '';
    const p = numberProblem(text, data.bounds.costs[r.id]);
    if (p !== null) { fieldProblems[`cost.${r.id}`] = p; continue; }
    const n = Number(text);
    if (n === data.effective.costs[r.id]) continue;
    costChanges[r.id] = n === data.defaults.costs[r.id] ? null : n;
  }
  const monthlyChanges: Record<string, number | null> = {};
  for (const r of PLAN_ROWS) {
    const text = monthly[r.id] ?? '';
    const p = numberProblem(text, data.bounds.monthly);
    if (p !== null) { fieldProblems[`monthly.${r.id}`] = p; continue; }
    const n = Number(text);
    if (n === data.effective.monthly[r.id]) continue;
    monthlyChanges[r.id] = n === data.defaults.monthly[r.id] ? null : n;
  }
  const changes = Object.keys(featureChanges).length + Object.keys(costChanges).length + Object.keys(monthlyChanges).length;
  const invalid = Object.keys(fieldProblems).length;
  const anySet = Object.keys(data.settings.overrides.costs ?? {}).length + Object.keys(data.settings.overrides.monthly ?? {}).length > 0
    || FEATURE_ROWS.some((r) => !data.settings.features[r.id]);

  const save = async (): Promise<void> => {
    setSaid(null);
    if (invalid > 0) { setProblems(fieldProblems); setSaid({ text: `${String(invalid)} ${invalid === 1 ? 'value needs' : 'values need'} a look before saving.`, tone: 'bad' }); return; }
    setBusy(true);
    const result = await adminChange<AiReport>('/ai', { features: featureChanges, costs: costChanges, monthly: monthlyChanges }, 'change the AI settings');
    setBusy(false);
    if (!result.ok) { setProblems(result.problems ?? {}); setSaid({ text: result.message, tone: 'bad' }); return; }
    setSaid({ text: `Saved ${String(changes)} ${changes === 1 ? 'change' : 'changes'}. The studio uses them within a minute.`, tone: 'good' });
    await reload();
  };

  const clear = (key: string): void => { setProblems((p) => { const { [key]: _gone, ...rest } = p; return rest; }); };

  const numberField = (key: string, label: string, unit: string, value: string, set: (v: string) => void, def: number, isSet: boolean): React.JSX.Element => {
    const fieldId = `${id}-${key}`;
    const shownProblem = problems[key] ?? fieldProblems[key];
    return (
      <div key={key} className={`adm-field${isSet ? ' adm-changed' : ''}`} style={isSet ? { paddingLeft: 10 } : undefined}>
        <label htmlFor={fieldId}><span className="adm-legend">{label}</span></label>
        <div className="adm-unit">
          <input
            id={fieldId}
            className="ui-field"
            inputMode="numeric"
            value={value}
            data-ai-field={key}
            aria-invalid={shownProblem !== undefined}
            aria-describedby={`${fieldId}-hint`}
            onChange={(e) => { set(e.target.value); clear(key); }}
          />
          <span aria-hidden="true">{unit}</span>
        </div>
        <small id={`${fieldId}-hint`} className={shownProblem === undefined ? undefined : 'adm-error'}>
          {shownProblem ?? `Default ${count(def)}.`}
        </small>
      </div>
    );
  };

  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(); }} data-ai-form noValidate>
      <section className="adm-panel" aria-labelledby={`${id}-features`}>
        <h2 id={`${id}-features`} className="adm-h2">Features</h2>
        <p className="adm-note">Switching a feature off here hides it in the studio within a minute. Switching it on cannot pass the server: the server has to allow it too.</p>
        <ul className="adm-ai-features">
          {FEATURE_ROWS.map((r) => {
            const note = serverNote(r.id, data.server);
            const runs = data.effective.features[r.id];
            const boxId = `${id}-f-${r.id}`;
            return (
              <li key={r.id} className="adm-ai-feature" data-ai-feature={r.id}>
                <input
                  id={boxId}
                  type="checkbox"
                  className="adm-ai-check"
                  checked={features[r.id]}
                  aria-describedby={`${boxId}-hint`}
                  onChange={(e) => { const on = e.target.checked; setFeatures((f) => ({ ...f, [r.id]: on })); }}
                />
                <div>
                  <label htmlFor={boxId} className="adm-ai-label">{r.label}</label>
                  <p id={`${boxId}-hint`} className="adm-ai-hint">
                    {r.hint}{' '}
                    {note !== null
                      ? <span className="adm-ai-server" data-ai-server-off>{note}</span>
                      : <span data-ai-runs={runs ? 'yes' : 'no'}>{runs ? 'Running now.' : 'Off here, so not running.'}</span>}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="adm-panel" aria-labelledby={`${id}-costs`}>
        <h2 id={`${id}-costs`} className="adm-h2">What each use costs</h2>
        <p className="adm-note">In credits. Subtitles count each started minute of sound. A marked field differs from the default.</p>
        <div className="adm-fields">
          {COST_ROWS.map((r) => numberField(
            `cost.${r.id}`, r.label, r.unit, costs[r.id] ?? '', (v) => { setCosts((c) => ({ ...c, [r.id]: v })); },
            data.defaults.costs[r.id], data.settings.overrides.costs?.[r.id] !== undefined,
          ))}
        </div>
      </section>

      <section className="adm-panel" aria-labelledby={`${id}-monthly`}>
        <h2 id={`${id}-monthly`} className="adm-h2">Credits each month</h2>
        <p className="adm-note">Credits start again on the first of each month (UTC). A team shares one pool: this number times its seats. 0 gives a plan no AI.</p>
        <div className="adm-fields">
          {PLAN_ROWS.map((r) => numberField(
            `monthly.${r.id}`, r.label, r.unit, monthly[r.id] ?? '', (v) => { setMonthly((m) => ({ ...m, [r.id]: v })); },
            data.defaults.monthly[r.id], data.settings.overrides.monthly?.[r.id] !== undefined,
          ))}
        </div>
        <div className="adm-actions mt-4">
          <button type="submit" className="ui-btn ui-btn--primary" disabled={busy || changes === 0} data-ai-save>
            {changes === 0 ? 'No changes' : `Save ${String(changes)} ${changes === 1 ? 'change' : 'changes'}`}
          </button>
          <button type="button" className="ui-btn ui-btn--secondary" disabled={busy || !anySet} onClick={() => { setConfirmReset(true); }}>Reset to defaults…</button>
        </div>
        <Status text={said?.text ?? null} tone={said?.tone} testId="ai" />
        {data.updatedAt !== null && <p className="adm-note">Last changed {formatDayTime(data.updatedAt)}.</p>}
      </section>

      {confirmReset && (
        <AdminDialog
          title="Put every AI setting back to the default?"
          description="Every feature is switched on here again (the server still decides), and every cost and monthly credit goes back to the default."
          onClose={() => { setConfirmReset(false); }}
          testId="ai-reset"
        >
          <div className="adm-actions justify-end">
            <button type="button" className="ui-btn ui-btn--secondary" onClick={() => { setConfirmReset(false); }}>Cancel</button>
            <button
              type="button"
              className="ui-btn ui-btn--danger"
              onClick={() => {
                void adminChange('/ai/reset', {}, 'reset the AI settings').then(async (result) => {
                  setConfirmReset(false);
                  if (!result.ok) { setSaid({ text: result.message, tone: 'bad' }); return; }
                  setSaid({ text: 'Every AI setting is back to the default.', tone: 'good' });
                  await reload();
                });
              }}
            >Reset to defaults</button>
          </div>
        </AdminDialog>
      )}
    </form>
  );
}

function MonthUse({ data }: { readonly data: AiReport }): React.JSX.Element {
  const id = useId();
  const rows: { readonly key: Plan | 'gone'; readonly label: string }[] = [
    { key: 'free', label: 'Free' },
    { key: 'pro', label: 'Pro' },
    { key: 'team', label: 'Team' },
    ...(data.use.byPlan.gone.pools > 0 ? [{ key: 'gone' as const, label: 'Accounts since deleted' }] : []),
  ];
  const total = rows.reduce((n, r) => n + data.use.byPlan[r.key].credits, 0);
  return (
    <section className="adm-panel" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="adm-h2">Credits used in {monthName(data.use.month)}</h2>
      <p className="adm-note">Counts only, by each account&rsquo;s plan now. A team counts once, as its owner. No prompts or answers are kept.</p>
      <div className="adm-table-wrap">
        <table className="adm-table adm-table--cards" data-ai-use>
          <caption className="sr-only">AI credits used this month, by plan</caption>
          <thead>
            <tr><th scope="col">Plan</th><th scope="col" className="num">Accounts that used AI</th><th scope="col" className="num">Credits used</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} data-ai-use-plan={r.key}>
                <th scope="row">{r.label}</th>
                <td className="num" data-label="Accounts that used AI">{count(data.use.byPlan[r.key].pools)}</td>
                <td className="num" data-label="Credits used">{count(data.use.byPlan[r.key].credits)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td data-label="Plan">All plans</td><td className="num" data-label="Accounts that used AI">{count(rows.reduce((n, r) => n + data.use.byPlan[r.key].pools, 0))}</td><td className="num" data-label="Credits used" data-ai-use-total>{count(total)}</td></tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
