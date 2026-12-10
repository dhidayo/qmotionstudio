import { useCallback, useEffect, useId, useState } from 'react';
import type { SavedQuote } from '../../../server/adminData';
import type { Catalogue } from '@/plans/catalogue';
import { CURRENCIES, formatMoney, type Rates } from '@/plans/currency';
import {
  customQuote, defaultQuoteInput, parseQuoteInput,
  type CalculatorRates, type CustomQuote, type CustomQuoteInput, type SupportLevel,
} from '@/plans/customQuote';
import { adminChange, adminGet } from '../api';
import { count, formatDayTime, usd } from '../format';
import { Loading, PageTitle, Problem, Status, type Tone } from '../ui';

type Pricing = { readonly catalogue: Catalogue; readonly rates: Rates | null; readonly calculatorRates: CalculatorRates };
type Unit = 'GB' | 'TB';

/** The form as typed: text, so a half-typed number is not thrown away. */
type Draft = {
  readonly people: string;
  readonly storage: string;
  readonly unit: Unit;
  /** False until the admin types a storage amount: until then it follows 25 GB a person. */
  readonly storageTouched: boolean;
  readonly xPosts: string;
  readonly xLinkPosts: string;
  readonly support: SupportLevel;
  readonly billing: 'monthly' | 'yearly';
  readonly discount: string;
  readonly currency: string;
};

function draftFrom(input: CustomQuoteInput): Draft {
  const tb = input.storageGb >= 1000 && input.storageGb % 1000 === 0;
  return {
    people: String(input.people),
    storage: String(tb ? input.storageGb / 1000 : input.storageGb),
    unit: tb ? 'TB' : 'GB',
    storageTouched: false,
    xPosts: String(input.xPosts),
    xLinkPosts: String(input.xLinkPosts),
    support: input.support,
    billing: input.billing,
    discount: String(input.discountPercent),
    currency: input.currency,
  };
}

const num = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text));

function inputFrom(d: Draft, catalogue: Catalogue): ReturnType<typeof parseQuoteInput> {
  const people = num(d.people);
  const storageGb = d.storageTouched ? num(d.storage) * (d.unit === 'TB' ? 1000 : 1) : people * catalogue.custom.storageGbPerPerson;
  return parseQuoteInput({
    people,
    storageGb,
    xPosts: num(d.xPosts),
    xLinkPosts: num(d.xLinkPosts),
    support: d.support,
    billing: d.billing,
    discountPercent: num(d.discount),
    currency: d.currency,
  });
}

/**
 * The custom plan calculator (D-189), for teams past the largest bundle.
 * It works the price out here as the admin types, with the stored prices and
 * rates; a saved quote is worked out again on the server with the same code.
 */
export function CalculatorSection(): React.JSX.Element {
  const [pricing, setPricing] = useState<Pricing | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [quotes, setQuotes] = useState<SavedQuote[] | null>(null);

  const loadQuotes = useCallback(async () => {
    const result = await adminGet<{ quotes: SavedQuote[] }>('/quotes');
    if (result.ok) setQuotes(result.data.quotes);
  }, []);
  useEffect(() => {
    void adminGet<Pricing>('/pricing').then((result) => {
      if (result.ok) setPricing(result.data); else setProblem(result.message);
    });
    void loadQuotes();
  }, [loadQuotes]);

  return (
    <>
      <PageTitle lede="For teams of 50 or more. Rates for X posts, support, fees and storage are set under Pricing.">Custom plan calculator</PageTitle>
      {problem !== null && <Problem text={problem} />}
      {pricing === null && problem === null && <Loading />}
      {pricing !== null && <Calculator pricing={pricing} onSaved={loadQuotes} />}
      <SavedQuotes quotes={quotes} />
    </>
  );
}

function Calculator({ pricing, onSaved }: { readonly pricing: Pricing; readonly onSaved: () => Promise<void> }): React.JSX.Element {
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(defaultQuoteInput(pricing.catalogue)));
  const [label, setLabel] = useState('');
  const [said, setSaid] = useState<{ text: string; tone: Tone } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Draft>): void => { setDraft((d) => ({ ...d, ...patch })); };

  const parsed = inputFrom(draft, pricing.catalogue);
  const quote = parsed.ok ? customQuote(parsed.input, pricing.catalogue, pricing.calculatorRates, pricing.rates) : null;
  const shownStorage = draft.storageTouched ? draft.storage : String(num(draft.people) * pricing.catalogue.custom.storageGbPerPerson / (draft.unit === 'TB' ? 1000 : 1) || '');

  const field = (key: 'people' | 'xPosts' | 'xLinkPosts' | 'discount', text: string, hint?: string): React.JSX.Element => (
    <label className="adm-field" htmlFor={`${id}-${key}`}>
      <span>{text}</span>
      <input
        id={`${id}-${key}`}
        className="ui-field"
        inputMode="numeric"
        value={draft[key]}
        data-input={key}
        onChange={(e) => { set({ [key]: e.target.value }); }}
        aria-describedby={hint === undefined ? undefined : `${id}-${key}-hint`}
      />
      {hint !== undefined && <small id={`${id}-${key}-hint`}>{hint}</small>}
    </label>
  );

  return (
    <div className="adm-calc">
      <form className="adm-panel adm-form" aria-labelledby={`${id}-in`} onSubmit={(e) => { e.preventDefault(); }} data-calculator>
        <h2 id={`${id}-in`} className="adm-h2">The team</h2>
        <div className="adm-fields">
          {field('people', 'People', `${usd(pricing.catalogue.custom.perPersonCentsFrom)} a person a month from ${String(pricing.catalogue.teams.at(-1)?.seats ?? 50)}`)}
          <div className="adm-field">
            <label htmlFor={`${id}-storage`}><span className="adm-legend">Storage for the team</span></label>
            <div className="adm-unit">
              <input
                id={`${id}-storage`}
                className="ui-field"
                inputMode="decimal"
                value={shownStorage}
                data-input="storage"
                aria-describedby={`${id}-storage-hint`}
                onChange={(e) => { set({ storage: e.target.value, storageTouched: true }); }}
              />
              <select
                className="ui-field"
                aria-label="Storage unit"
                value={draft.unit}
                data-input="unit"
                onChange={(e) => {
                  const unit = e.target.value as Unit;
                  if (draft.storageTouched) set({ unit });
                  else set({ unit, storage: String(num(draft.people) * pricing.catalogue.custom.storageGbPerPerson / (unit === 'TB' ? 1000 : 1)) });
                }}
              >
                <option value="GB">GB</option>
                <option value="TB">TB</option>
              </select>
            </div>
            <small id={`${id}-storage-hint`}>
              {count(pricing.catalogue.custom.storageGbPerPerson)} GB a person is included. Above it, {usd(pricing.catalogue.extraStorage.monthlyCents)} for each {count(pricing.catalogue.extraStorage.blockGb)} GB.
              {draft.storageTouched && <> <button type="button" className="adm-link" onClick={() => { set({ storageTouched: false }); }}>Use the included amount</button></>}
            </small>
          </div>
          {field('xPosts', 'X posts a month, without a link', `At cost: ${formatCents(pricing.calculatorRates.xPostCents)} each`)}
          {field('xLinkPosts', 'X posts a month, with a link', `At cost: ${formatCents(pricing.calculatorRates.xLinkPostCents)} each`)}
        </div>

        <fieldset>
          <legend className="adm-legend mb-1">Support</legend>
          <label className="adm-choice"><input type="radio" name={`${id}-support`} checked={draft.support === 'standard'} onChange={() => { set({ support: 'standard' }); }} data-input="support-standard" />Standard</label>
          <label className="adm-choice"><input type="radio" name={`${id}-support`} checked={draft.support === 'priority'} onChange={() => { set({ support: 'priority' }); }} data-input="support-priority" />Priority, {usd(pricing.calculatorRates.prioritySupportMonthlyCents)} a month</label>
        </fieldset>
        <fieldset>
          <legend className="adm-legend mb-1">Billing</legend>
          <label className="adm-choice"><input type="radio" name={`${id}-billing`} checked={draft.billing === 'monthly'} onChange={() => { set({ billing: 'monthly' }); }} data-input="billing-monthly" />Monthly</label>
          <label className="adm-choice"><input type="radio" name={`${id}-billing`} checked={draft.billing === 'yearly'} onChange={() => { set({ billing: 'yearly' }); }} data-input="billing-yearly" />Yearly ({pricing.catalogue.yearly.monthsCharged} months charged)</label>
        </fieldset>
        <div className="adm-fields">
          {field('discount', 'Discount (%)', 'Off people, storage and support. Never off X posts.')}
          <label className="adm-field" htmlFor={`${id}-currency`}>
            <span>Currency</span>
            <select id={`${id}-currency`} className="ui-field" value={draft.currency} data-input="currency" onChange={(e) => { set({ currency: e.target.value }); }}>
              {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
            </select>
          </label>
        </div>
      </form>

      <section className="adm-panel" aria-labelledby={`${id}-out`} aria-live="polite" data-quote>
        <h2 id={`${id}-out`} className="adm-h2">The price</h2>
        {!parsed.ok && <Problem text={parsed.problem} />}
        {quote !== null && <Breakdown quote={quote} pricing={pricing} />}
        {quote !== null && (
          <form
            className="adm-row mt-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!parsed.ok) return;
              if (label.trim() === '') { setSaid({ text: 'Name the quote first: who it is for.', tone: 'bad' }); return; }
              setBusy(true);
              setSaid(null);
              void adminChange<{ id: string; quote: CustomQuote }>('/quotes', { label: label.trim(), input: parsed.input }, 'save this quote').then(async (result) => {
                setBusy(false);
                if (!result.ok) { setSaid({ text: result.message, tone: 'bad' }); return; }
                setSaid({ text: `Saved. ${usd(result.data.quote.totalPerYearCents)} a year.`, tone: 'good' });
                setLabel('');
                await onSaved();
              });
            }}
          >
            <label className="adm-field grow" htmlFor={`${id}-label`} style={{ minWidth: 200 }}>
              <span>Who it is for</span>
              <input id={`${id}-label`} className="ui-field" maxLength={120} value={label} data-input="label" onChange={(e) => { setLabel(e.target.value); }} />
            </label>
            <button type="submit" className="ui-btn ui-btn--primary" disabled={busy}>Save quote</button>
          </form>
        )}
        <Status text={said?.text ?? null} tone={said?.tone} testId="quote" />
      </section>
    </div>
  );
}

/** "$0.015" from 1.5 cents. */
function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(cents % 1 === 0 ? 2 : 3)}`;
}

function Breakdown({ quote, pricing }: { readonly quote: CustomQuote; readonly pricing: Pricing }): React.JSX.Element {
  const m = quote.monthly;
  const p = quote.payment;
  const i = quote.input;
  const yearly = i.billing === 'yearly';
  const local = quote.local;
  const noRate = i.currency !== 'USD' && local === null;
  return (
    <>
      <p className="adm-result" data-total-year>{usd(quote.totalPerYearCents)} a year</p>
      <p className="adm-note" data-total-month>
        {usd(quote.totalPerMonthCents)} a month{yearly ? ' on average, paid once a year' : ''}.
        {local !== null && <> About <strong data-local-year>{formatMoney(local.perYear, local.currency)}</strong> a year, {formatMoney(local.perMonth, local.currency)} a month.</>}
        {noRate && <> No rate for {i.currency} yet: refresh the rates under Pricing.</>}
      </p>

      <div className="adm-table-wrap">
        <table className="adm-table" data-breakdown>
          <caption>A month, before billing</caption>
          <tbody>
            <tr><th scope="row">{count(i.people)} people at {usd(m.perPersonCents)}</th><td className="num">{usd(m.peopleCents)}</td></tr>
            <tr>
              <th scope="row">Storage: {count(i.storageGb)} GB, {count(m.includedGb)} GB included{m.extraBlocks > 0 ? `, ${count(m.extraBlocks)} × ${count(pricing.catalogue.extraStorage.blockGb)} GB more` : ''}</th>
              <td className="num">{usd(m.storageCents)}</td>
            </tr>
            <tr><th scope="row">Support: {i.support === 'priority' ? 'priority' : 'standard'}</th><td className="num">{usd(m.supportCents)}</td></tr>
            {m.discountCents > 0 && <tr><th scope="row">Discount, {i.discountPercent}%</th><td className="num">−{usd(m.discountCents)}</td></tr>}
            <tr><th scope="row">X posts at cost: {count(i.xPosts)} plain, {count(i.xLinkPosts)} with a link</th><td className="num">{usd(m.xCents)}</td></tr>
          </tbody>
        </table>
      </div>

      <div className="adm-table-wrap mt-3">
        <table className="adm-table" data-payment>
          <caption>{yearly ? 'The yearly payment' : 'Each monthly payment'}</caption>
          <tbody>
            <tr><th scope="row">Plan{yearly ? `, ${String(pricing.catalogue.yearly.monthsCharged)} months` : ''}</th><td className="num">{usd(p.planCents)}</td></tr>
            <tr><th scope="row">X posts{yearly ? ', 12 months' : ''}</th><td className="num">{usd(p.xCents)}</td></tr>
            <tr><th scope="row">Payment fee allowance ({pricing.calculatorRates.paymentFeePercent}% + {usd(pricing.calculatorRates.paymentFeeFixedCents)})</th><td className="num">{usd(p.feeAllowanceCents)}</td></tr>
          </tbody>
          <tfoot><tr><td>Total{yearly ? ' a year' : ' a month'}</td><td className="num" data-payment-total>{usd(p.totalCents)}</td></tr></tfoot>
        </table>
      </div>

      <div className="adm-table-wrap mt-3">
        <table className="adm-table" data-cost>
          <caption>What it costs us, a year</caption>
          <tbody>
            <tr><th scope="row">R2 storage, {count(quote.cost.storageGb)} GB as if full</th><td className="num">{usd(quote.cost.r2Cents)}</td></tr>
            <tr><th scope="row">X posts</th><td className="num">{usd(quote.cost.xCents)}</td></tr>
            <tr><th scope="row">Payment fees</th><td className="num">{usd(quote.cost.feesCents)}</td></tr>
          </tbody>
          <tfoot>
            <tr><td>Our cost</td><td className="num">{usd(quote.cost.totalCents)}</td></tr>
            <tr><td>Margin</td><td className="num" data-margin>{usd(quote.marginPerYearCents)} ({quote.marginPercent}%)</td></tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}

function SavedQuotes({ quotes }: { readonly quotes: SavedQuote[] | null }): React.JSX.Element {
  return (
    <section className="mt-2" aria-labelledby="adm-saved-quotes">
      <h2 id="adm-saved-quotes" className="adm-h2 mb-2">Saved quotes</h2>
      <p className="adm-note">Kept for orders, which arrive with D-190.</p>
      {quotes === null && <Loading />}
      {quotes !== null && quotes.length === 0 && <p className="adm-note">None yet.</p>}
      {quotes !== null && quotes.length > 0 && (
        <div className="adm-table-wrap">
          <table className="adm-table adm-table--cards" data-saved-quotes>
            <caption className="sr-only">Saved quotes, newest first</caption>
            <thead>
              <tr><th scope="col">For</th><th scope="col">People</th><th scope="col">Billing</th><th scope="col" className="num">A year</th><th scope="col">Saved</th><th scope="col">Order link</th></tr>
            </thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id}>
                  <td data-label="For">{q.label}</td>
                  <td data-label="People">{count(q.input.people)}</td>
                  <td data-label="Billing">{q.input.billing === 'yearly' ? 'Yearly' : 'Monthly'}</td>
                  <td data-label="A year" className="num">
                    {usd(q.totalUsdCents)}
                    {q.result.local !== null && <div className="text-ink-muted">{formatMoney(q.result.local.perYear, q.result.local.currency)}</div>}
                  </td>
                  <td data-label="Saved">{formatDayTime(q.createdAt)}{q.createdByEmail !== null && <div className="text-ink-muted">{q.createdByEmail}</div>}</td>
                  <td data-label="Order link">
                    {/* D-190: send this to the buyer; it opens the order form at this price for 30 days. */}
                    <a href={`/order?quote=${encodeURIComponent(q.id)}`} data-quote-order-link>Order form for {q.label}</a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
