import { useCallback, useEffect, useId, useState } from 'react';
import type { StoredOverride } from '../../../server/plans';
import { applyOverrides, catalogueWarnings, forBilling, overrideProblem, type Catalogue, type Override } from '@/plans/catalogue';
import { CURRENCIES, type RATES_ATTRIBUTION, type Rates } from '@/plans/currency';
import { CALCULATOR_RATE_RULES, calculatorRateProblem, type CalculatorRates } from '@/plans/customQuote';
import { adminChange, adminGet } from '../api';
import { count, formatDayTime, usd } from '../format';
import { AdminDialog, Loading, PageTitle, Problem, Status, type Tone } from '../ui';

type Pricing = {
  readonly defaults: Catalogue;
  readonly catalogue: Catalogue;
  readonly overrides: StoredOverride[];
  readonly keys: string[];
  readonly rates: Rates | null;
  readonly ratesStale: boolean;
  readonly attribution: typeof RATES_ATTRIBUTION;
  readonly calculatorRates: CalculatorRates;
  readonly calculatorRatesUpdatedAt: number | null;
};

type Said = { readonly text: string; readonly tone: Tone } | null;
type SaidProps = { readonly said: Said; readonly setSaid: (said: Said) => void };

/** What a catalogue key is, in words, and the unit its field is typed in. */
export function keyInfo(key: string): { readonly label: string; readonly unit: 'usd' | 'gb' | 'months' } {
  const team = /^team\.(\d+)\.(monthlyCents|storageGb)$/.exec(key);
  if (team) return team[2] === 'monthlyCents' ? { label: `Team of ${team[1] ?? ''}: price a month`, unit: 'usd' } : { label: `Team of ${team[1] ?? ''}: storage`, unit: 'gb' };
  switch (key) {
    case 'free.storageGb': return { label: 'Free: storage', unit: 'gb' };
    case 'pro.monthlyCents': return { label: 'Pro: price a month', unit: 'usd' };
    case 'pro.storageGb': return { label: 'Pro: storage', unit: 'gb' };
    case 'custom.perPersonCentsFrom': return { label: 'Custom teams: price a person a month', unit: 'usd' };
    case 'custom.storageGbPerPerson': return { label: 'Custom teams: storage included a person', unit: 'gb' };
    case 'extraStorage.monthlyCents': return { label: 'Extra storage: each 100 GB a month', unit: 'usd' };
    case 'yearly.monthsCharged': return { label: 'Yearly billing: months charged for 12', unit: 'months' };
    default: return { label: key, unit: 'gb' };
  }
}

/** A key's value in a catalogue. */
export function valueOf(c: Catalogue, key: string): number {
  const team = /^team\.(\d+)\.(monthlyCents|storageGb)$/.exec(key);
  if (team) {
    const t = c.teams.find((x) => String(x.seats) === team[1]);
    return t ? (team[2] === 'monthlyCents' ? t.monthlyCents : t.storageGb) : 0;
  }
  switch (key) {
    case 'free.storageGb': return c.free.storageGb;
    case 'pro.monthlyCents': return c.pro.monthlyCents;
    case 'pro.storageGb': return c.pro.storageGb;
    case 'custom.perPersonCentsFrom': return c.custom.perPersonCentsFrom;
    case 'custom.storageGbPerPerson': return c.custom.storageGbPerPerson;
    case 'extraStorage.monthlyCents': return c.extraStorage.monthlyCents;
    case 'yearly.monthsCharged': return c.yearly.monthsCharged;
    default: return 0;
  }
}

/** The field's text for a stored value: dollars for prices. */
const shown = (key: string, value: number): string => (keyInfo(key).unit === 'usd' ? (value / 100).toFixed(2) : String(value));

/** The stored value for a field's text, or NaN. */
function stored(key: string, text: string): number {
  if (text.trim() === '') return Number.NaN;
  const n = Number(text);
  return keyInfo(key).unit === 'usd' ? Math.round(n * 100) : n;
}

/** Pricing (D-189): the catalogue's overrides, exchange rates, and the calculator's rates. */
export function PricingSection(): React.JSX.Element {
  const [data, setData] = useState<Pricing | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Kept here: a save reloads the forms with the stored values, and what it said must outlive that.
  const [pricingSaid, setPricingSaid] = useState<Said>(null);
  const [ratesSaid, setRatesSaid] = useState<Said>(null);

  const load = useCallback(async () => {
    const result = await adminGet<Pricing>('/pricing');
    if (result.ok) { setData(result.data); setProblem(null); } else setProblem(result.message);
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <>
      <PageTitle lede="Changes show on the public pricing page at once. Every change is checked, and kept in the audit log.">Pricing</PageTitle>
      {problem !== null && <Problem text={problem} />}
      {data === null && problem === null && <Loading />}
      {data !== null && (
        <>
          <CatalogueEditor key={JSON.stringify(data.overrides)} data={data} reload={load} said={pricingSaid} setSaid={setPricingSaid} />
          <RatesPanel data={data} reload={load} />
          <CalculatorRatesForm key={JSON.stringify(data.calculatorRates)} data={data} reload={load} said={ratesSaid} setSaid={setRatesSaid} />
        </>
      )}
    </>
  );
}

function CatalogueEditor({ data, reload, said, setSaid }: { readonly data: Pricing; readonly reload: () => Promise<void> } & SaidProps): React.JSX.Element {
  const id = useId();
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(data.keys.map((k) => [k, shown(k, valueOf(data.catalogue, k))])));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const overridden = new Map(data.overrides.map((o) => [o.key, o]));
  // Each field's own problem, as typed; the server checks the same rules again.
  const fieldProblems: Record<string, string> = {};
  const draftOverrides: Override[] = [];
  for (const key of data.keys) {
    const value = stored(key, draft[key] ?? '');
    const p = overrideProblem(key, value);
    if (p !== null) fieldProblems[key] = p;
    else draftOverrides.push({ key, value });
  }
  const preview = applyOverrides(data.defaults, draftOverrides);
  const warnings = catalogueWarnings(preview);

  const changed: Record<string, number | null> = {};
  for (const o of draftOverrides) {
    const now = valueOf(data.catalogue, o.key);
    if (o.value === now) continue;
    // Back to the default: take the override away rather than store the same number.
    changed[o.key] = o.value === valueOf(data.defaults, o.key) && overridden.has(o.key) ? null : o.value;
  }
  const changes = Object.keys(changed).length;
  const invalid = Object.keys(fieldProblems).length;

  const save = async (): Promise<void> => {
    setSaid(null);
    if (invalid > 0) { setProblems(fieldProblems); setSaid({ text: `${String(invalid)} ${invalid === 1 ? 'value needs' : 'values need'} a look before saving.`, tone: 'bad' }); return; }
    setBusy(true);
    const result = await adminChange<unknown>('/pricing', { set: changed }, 'change the prices');
    setBusy(false);
    if (!result.ok) { setProblems(result.problems ?? {}); setSaid({ text: result.message, tone: 'bad' }); return; }
    setSaid({ text: `Saved ${String(changes)} ${changes === 1 ? 'change' : 'changes'}. The pricing page shows them now.`, tone: 'good' });
    await reload();
  };

  return (
    <section className="adm-panel" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="adm-h2">Plans and prices</h2>
      <p className="adm-note">In US dollars. A marked field differs from the default.</p>
      <form
        onSubmit={(event) => { event.preventDefault(); void save(); }}
        data-pricing-form
        noValidate
      >
        <div className="adm-fields">
          {data.keys.map((key) => {
            const info = keyInfo(key);
            const problem = problems[key] ?? (draft[key] !== shown(key, valueOf(data.catalogue, key)) ? fieldProblems[key] : undefined);
            const fieldId = `${id}-${key}`;
            const isOverride = overridden.has(key);
            return (
              <div key={key} className={`adm-field${isOverride ? ' adm-changed' : ''}`} style={isOverride ? { paddingLeft: 10 } : undefined}>
                <label htmlFor={fieldId}><span className="adm-legend">{info.label}</span></label>
                <div className="adm-unit">
                  {info.unit === 'usd' && <span aria-hidden="true">$</span>}
                  <input
                    id={fieldId}
                    className="ui-field"
                    inputMode="decimal"
                    value={draft[key] ?? ''}
                    data-key={key}
                    aria-invalid={problem !== undefined}
                    aria-describedby={`${fieldId}-hint`}
                    onChange={(e) => { setDraft((d) => ({ ...d, [key]: e.target.value })); setProblems((p) => { const { [key]: _gone, ...rest } = p; return rest; }); }}
                  />
                  {info.unit === 'gb' && <span aria-hidden="true">GB</span>}
                  {info.unit === 'months' && <span aria-hidden="true">months</span>}
                </div>
                <small id={`${fieldId}-hint`} className={problem === undefined ? undefined : 'adm-error'}>
                  {problem ?? `Default ${info.unit === 'usd' ? usd(valueOf(data.defaults, key)) : `${count(valueOf(data.defaults, key))}${info.unit === 'gb' ? ' GB' : ' months'}`}${isOverride ? `. Changed ${formatDayTime(overridden.get(key)?.updatedAt)}` : ''}`}
                </small>
              </div>
            );
          })}
        </div>

        <h3 className="adm-h3 adm-gap">Preview of the public prices</h3>
        <PricePreview catalogue={preview} />
        {warnings.length > 0 && (
          <ul className="adm-warnings" aria-label="Worth a second look">
            {warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        )}

        <div className="adm-actions mt-4">
          <button type="submit" className="ui-btn ui-btn--primary" disabled={busy || changes === 0}>
            {changes === 0 ? 'No changes' : `Save ${String(changes)} ${changes === 1 ? 'change' : 'changes'}`}
          </button>
          <button type="button" className="ui-btn ui-btn--secondary" disabled={busy || data.overrides.length === 0} onClick={() => { setConfirmReset(true); }}>Reset to defaults…</button>
        </div>
        <Status text={said?.text ?? null} tone={said?.tone} testId="pricing" />
      </form>

      {confirmReset && (
        <AdminDialog
          title="Reset every price to the default?"
          description={<>This removes all {data.overrides.length} {data.overrides.length === 1 ? 'change' : 'changes'}. The pricing page shows the default prices at once.</>}
          onClose={() => { setConfirmReset(false); }}
          testId="reset"
        >
          <div className="adm-actions justify-end">
            <button type="button" className="ui-btn ui-btn--secondary" onClick={() => { setConfirmReset(false); }}>Cancel</button>
            <button
              type="button"
              className="ui-btn ui-btn--danger"
              onClick={() => {
                void adminChange('/pricing/reset', {}, 'reset the prices').then(async (result) => {
                  setConfirmReset(false);
                  if (!result.ok) { setSaid({ text: result.message, tone: 'bad' }); return; }
                  setSaid({ text: 'Every price is back to the default.', tone: 'good' });
                  await reload();
                });
              }}
            >Reset to defaults</button>
          </div>
        </AdminDialog>
      )}
    </section>
  );
}

function PricePreview({ catalogue }: { readonly catalogue: Catalogue }): React.JSX.Element {
  const rows = [
    { name: 'Free', month: 0, storage: `${count(catalogue.free.storageGb)} GB` },
    { name: 'Pro', month: catalogue.pro.monthlyCents, storage: `${count(catalogue.pro.storageGb)} GB` },
    ...catalogue.teams.map((t) => ({ name: `Team of ${String(t.seats)}`, month: t.monthlyCents, storage: `${count(t.storageGb)} GB shared` })),
  ];
  return (
    <div className="adm-table-wrap">
      <table className="adm-table" data-price-preview>
        <caption className="sr-only">Public prices with these values</caption>
        <thead>
          <tr><th scope="col">Plan</th><th scope="col" className="num">A month</th><th scope="col" className="num">A year</th><th scope="col">Storage</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <th scope="row">{r.name}</th>
              <td className="num">{usd(r.month)}</td>
              <td className="num">{usd(forBilling(r.month, 'yearly', catalogue))}</td>
              <td>{r.storage}</td>
            </tr>
          ))}
          <tr>
            <th scope="row">More people</th>
            <td className="num">{usd(catalogue.custom.perPersonCentsFrom)} a person</td>
            <td className="num">{usd(forBilling(catalogue.custom.perPersonCentsFrom, 'yearly', catalogue))} a person</td>
            <td>{count(catalogue.custom.storageGbPerPerson)} GB a person</td>
          </tr>
          <tr>
            <th scope="row">Extra storage</th>
            <td className="num">{usd(catalogue.extraStorage.monthlyCents)}</td>
            <td className="num">{usd(forBilling(catalogue.extraStorage.monthlyCents, 'yearly', catalogue))}</td>
            <td>Each {count(catalogue.extraStorage.blockGb)} GB</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function RatesPanel({ data, reload }: { readonly data: Pricing; readonly reload: () => Promise<void> }): React.JSX.Element {
  const id = useId();
  const [said, setSaid] = useState<Said>(null);
  const [busy, setBusy] = useState(false);
  const rates = data.rates;
  return (
    <section className="adm-panel" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="adm-h2">Exchange rates</h2>
      {rates === null
        ? <p className="adm-note">No rates yet. Prices show in US dollars only until they arrive.</p>
        : (
          <>
            <p className="adm-note" data-rates-date>
              Rates of {formatDayTime(rates.updatedAt)}, fetched {formatDayTime(rates.fetchedAt)}.{data.ratesStale ? ' These are older than a day: the last refresh did not work.' : ''}{' '}
              <a href={data.attribution.href} rel="noopener noreferrer" target="_blank">{data.attribution.text}</a>
            </p>
            <div className="adm-table-wrap">
              <table className="adm-table" data-rates>
                <caption className="sr-only">One US dollar in each currency offered</caption>
                <thead><tr><th scope="col">Currency</th><th scope="col" className="num">One US dollar</th></tr></thead>
                <tbody>
                  {CURRENCIES.filter((c) => c.code !== 'USD').map((c) => (
                    <tr key={c.code}>
                      <th scope="row">{c.name} ({c.code})</th>
                      <td className="num">{rates.rates[c.code] === undefined ? 'No rate' : String(rates.rates[c.code])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      <div className="adm-actions mt-3">
        <button
          type="button"
          className="ui-btn ui-btn--secondary"
          disabled={busy}
          data-action="refresh-rates"
          onClick={() => {
            setBusy(true);
            setSaid(null);
            void adminChange<{ fetched: boolean }>('/rates/refresh', {}, 'refresh the exchange rates').then(async (result) => {
              setBusy(false);
              if (!result.ok) { setSaid({ text: result.message, tone: 'bad' }); return; }
              setSaid(result.data.fetched ? { text: 'Rates refreshed.', tone: 'good' } : { text: 'The rates service did not answer. The last rates are kept.', tone: 'bad' });
              await reload();
            });
          }}
        >{busy ? 'Refreshing…' : 'Refresh now'}</button>
      </div>
      <Status text={said?.text ?? null} tone={said?.tone} testId="rates" />
    </section>
  );
}

function CalculatorRatesForm({ data, reload, said, setSaid }: { readonly data: Pricing; readonly reload: () => Promise<void> } & SaidProps): React.JSX.Element {
  const id = useId();
  const keys = Object.keys(CALCULATOR_RATE_RULES) as (keyof CalculatorRates)[];
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(keys.map((k) => [k, String(data.calculatorRates[k])])));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  return (
    <section className="adm-panel" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="adm-h2">The custom plan calculator’s rates</h2>
      <p className="adm-note">
        What X posts, priority support, payment fees and R2 storage cost. The calculator uses these.
        {data.calculatorRatesUpdatedAt !== null && <> Last changed {formatDayTime(data.calculatorRatesUpdatedAt)}.</>}
      </p>
      <form
        noValidate
        data-calculator-rates-form
        onSubmit={(event) => {
          event.preventDefault();
          setSaid(null);
          const rates: Record<string, number> = {};
          const found: Record<string, string> = {};
          for (const k of keys) {
            const text = draft[k] ?? '';
            const value = text.trim() === '' ? Number.NaN : Number(text);
            const p = calculatorRateProblem(k, value);
            if (p !== null) found[k] = p; else rates[k] = value;
          }
          setProblems(found);
          if (Object.keys(found).length > 0) { setSaid({ text: 'Some rates need a look before saving.', tone: 'bad' }); return; }
          setBusy(true);
          void adminChange('/calculator-rates', { rates }, 'change the calculator’s rates').then(async (result) => {
            setBusy(false);
            if (!result.ok) { setProblems(result.problems ?? {}); setSaid({ text: result.message, tone: 'bad' }); return; }
            setSaid({ text: 'Calculator rates saved.', tone: 'good' });
            await reload();
          });
        }}
      >
        <div className="adm-fields">
          {keys.map((k) => {
            const fieldId = `${id}-${k}`;
            const problem = problems[k];
            return (
              <label key={k} className="adm-field" htmlFor={fieldId}>
                <span>{CALCULATOR_RATE_RULES[k].label}</span>
                <input
                  id={fieldId}
                  className="ui-field"
                  inputMode="decimal"
                  value={draft[k] ?? ''}
                  data-rate={k}
                  aria-invalid={problem !== undefined}
                  onChange={(e) => { setDraft((d) => ({ ...d, [k]: e.target.value })); }}
                />
                {problem !== undefined && <small className="adm-error">{problem}</small>}
              </label>
            );
          })}
        </div>
        <div className="adm-actions mt-4">
          <button type="submit" className="ui-btn ui-btn--primary" disabled={busy}>Save rates</button>
        </div>
        <Status text={said?.text ?? null} tone={said?.tone} testId="calculator-rates" />
      </form>
    </section>
  );
}
