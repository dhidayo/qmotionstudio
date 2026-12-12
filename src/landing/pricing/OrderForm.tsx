import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { getAccountState, isSignedIn, refreshAccount, useAccount } from '@/account/account';
import { requestSignIn } from '@/account/signIn';
import { turnstileToken } from '@/account/turnstile';
import { fetchQuote, placeOrder, type PublicOrder, type PublicPayment, type QuoteSummary } from '@/orders/api';
import { CONSENT_TEXT, LIMITS, checkOrderInput, countries, isCountry, type OrderField } from '@/orders/order';
import { formatStorage, largestTeam, priceOf, type Billing, type Catalogue } from '@/plans/catalogue';
import { BASE_CURRENCY, RATES_ATTRIBUTION, availableCurrencies, currencyInfo, formatPrice, type Rates } from '@/plans/currency';
import { usePlans } from './usePlans';

/**
 * The order form (D-190). Every field has a visible label, and its error,
 * when there is one, is linked to it (`aria-describedby`) and listed in a
 * summary at the top that takes focus. No box is ticked in advance. The total
 * shows in the buyer's currency with US dollars beneath, which is the price.
 */

type PlanPick = { readonly kind: 'pro' } | { readonly kind: 'team'; readonly seats: number } | { readonly kind: 'quote'; readonly id: string };

type Draft = {
  readonly plan: PlanPick;
  readonly billing: Billing;
  readonly blocks: number;
  readonly currency: string | null;
  readonly name: string;
  readonly email: string;
  readonly organisation: string;
  readonly country: string;
  readonly note: string;
};

/** The choices kept while a buyer signs in with Google, which leaves the page (D-190). Never the consent boxes. */
const DRAFT_KEY = 'ms.orderDraft';

function readDraft(): Partial<Draft> | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    return raw === null ? null : JSON.parse(raw) as Partial<Draft>;
  } catch {
    return null;
  }
}

function keepDraft(draft: Draft): void {
  try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* storage refused: the address still has the plan */ }
}

function forgetDraft(): void {
  try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* nothing kept */ }
}

/** The plan the address asks for: `?plan=team&seats=5&billing=yearly&currency=GBP`, or `?quote=…`. */
function fromAddress(search: string, catalogue: Catalogue): { plan: PlanPick; billing: Billing | null; currency: string | null; customSeats: number | null } {
  const p = new URLSearchParams(search);
  const billing = p.get('billing') === 'yearly' ? 'yearly' : p.get('billing') === 'monthly' ? 'monthly' : null;
  const currency = p.get('currency');
  const quote = p.get('quote');
  if (quote !== null && /^[0-9a-f-]{36}$/.test(quote)) return { plan: { kind: 'quote', id: quote }, billing, currency, customSeats: null };
  const seats = Number(p.get('seats'));
  // A larger team than the list (the pricing page's custom size): priced by quote, so the largest team is
  // chosen and the note asks for the quote; the page says so.
  if (p.get('plan') === 'team' && p.get('custom') === '1' && Number.isInteger(seats) && seats > largestTeam(catalogue)) {
    return { plan: { kind: 'team', seats: largestTeam(catalogue) }, billing, currency, customSeats: Math.min(seats, 100_000) };
  }
  if (p.get('plan') === 'team' && catalogue.teams.some((t) => t.seats === seats)) return { plan: { kind: 'team', seats }, billing, currency, customSeats: null };
  if (p.get('plan') === 'team' && catalogue.teams[0] !== undefined) return { plan: { kind: 'team', seats: catalogue.teams[0].seats }, billing, currency, customSeats: null };
  return { plan: { kind: 'pro' }, billing, currency, customSeats: null };
}

function addressFor(draft: Draft): string {
  const params = new URLSearchParams();
  if (draft.plan.kind === 'quote') params.set('quote', draft.plan.id);
  else {
    params.set('plan', draft.plan.kind);
    if (draft.plan.kind === 'team') params.set('seats', String(draft.plan.seats));
  }
  params.set('billing', draft.billing);
  if (draft.currency !== null) params.set('currency', draft.currency);
  return `/order?${params.toString()}`;
}

function guessCountry(): string {
  for (const tag of navigator.languages.length > 0 ? navigator.languages : [navigator.language]) {
    try {
      const region = new Intl.Locale(tag).maximize().region;
      if (region !== undefined && /[-_][A-Za-z]{2}\b/.test(tag) && isCountry(region)) return region;
    } catch { /* not a tag Intl reads */ }
  }
  return '';
}

const PLAN_KEY = (plan: PlanPick): string => (plan.kind === 'team' ? `team-${String(plan.seats)}` : plan.kind === 'quote' ? 'quote' : 'pro');

export function OrderForm({ onPlaced }: { readonly onPlaced: (result: { order: PublicOrder; payment: PublicPayment }) => void }): React.JSX.Element {
  const plans = usePlans();
  const { catalogue, rates } = plans.payload;
  const account = useAccount();
  const id = useId();
  const captchaHost = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  const start = useMemo(() => {
    const asked = fromAddress(location.search, catalogue);
    const kept = readDraft();
    return { asked, kept };
    // Read once, as the page opens.
  }, []);

  const [plan, setPlan] = useState<PlanPick>(start.kept?.plan ?? start.asked.plan);
  const [billing, setBilling] = useState<Billing>(start.kept?.billing ?? start.asked.billing ?? plans.billing);
  const [blocks, setBlocks] = useState<number>(start.kept?.blocks ?? 0);
  const [chosenCurrency, setChosenCurrency] = useState<string | null>(start.kept?.currency ?? start.asked.currency);
  const [name, setName] = useState(start.kept?.name ?? '');
  const [email, setEmail] = useState(start.kept?.email ?? '');
  const [organisation, setOrganisation] = useState(start.kept?.organisation ?? '');
  const [country, setCountry] = useState(start.kept?.country ?? guessCountry());
  const [note, setNote] = useState(start.kept?.note ?? (start.asked.customSeats !== null ? `We need a team of ${String(start.asked.customSeats)} people. Please send us a quote.` : ''));
  const [consentTerms, setConsentTerms] = useState(false);
  const [consentStartNow, setConsentStartNow] = useState(false);
  const [consentNews, setConsentNews] = useState(false);
  const [problems, setProblems] = useState<Partial<Record<OrderField, string>>>({});
  const [formProblem, setFormProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const [quote, setQuote] = useState<QuoteSummary | null | 'loading' | 'missing'>(plan.kind === 'quote' ? 'loading' : null);

  // The draft has done its work once read: a later visit starts afresh.
  useEffect(() => { forgetDraft(); }, []);

  // Signed in: the account's address and name fill in whatever is empty.
  useEffect(() => {
    if (account.status !== 'signed-in') return;
    setEmail((now) => (now === '' ? account.account.email : now));
    setName((now) => (now === '' ? account.account.name : now));
  }, [account]);

  useEffect(() => {
    if (plan.kind !== 'quote') return undefined;
    let alive = true;
    void fetchQuote(plan.id).then((result) => {
      if (!alive) return;
      if (result.ok) { setQuote(result.data.quote); setBilling(result.data.quote.billing); } else setQuote('missing');
    });
    return () => { alive = false; };
  }, [plan]);

  const offered = availableCurrencies(rates);
  const currency = chosenCurrency !== null && offered.some((c) => c.code === chosenCurrency) ? chosenCurrency : plans.currency;

  const usdCents = useMemo((): number | null => {
    if (plan.kind === 'quote') return typeof quote === 'object' && quote !== null ? quote.usdCents : null;
    const choice = plan.kind === 'pro'
      ? { plan: 'pro' as const, billing, extraStorageBlocks: blocks }
      : { plan: 'team' as const, seats: plan.seats, billing, extraStorageBlocks: blocks };
    return priceOf(choice, catalogue)?.totalCents ?? null;
  }, [plan, billing, blocks, catalogue, quote]);

  const storageGb = useMemo((): number | null => {
    if (plan.kind === 'quote') return typeof quote === 'object' && quote !== null ? quote.storageGb : null;
    const choice = plan.kind === 'pro' ? { plan: 'pro' as const, billing, extraStorageBlocks: blocks } : { plan: 'team' as const, seats: plan.seats, billing, extraStorageBlocks: blocks };
    return priceOf(choice, catalogue)?.storageGb ?? null;
  }, [plan, billing, blocks, catalogue, quote]);

  const draft = (): Draft => ({ plan, billing, blocks, currency, name, email, organisation, country, note });

  const body = (): Record<string, unknown> => ({
    plan: plan.kind,
    ...(plan.kind === 'team' ? { seats: plan.seats } : {}),
    ...(plan.kind === 'quote' ? { quoteId: plan.id } : {}),
    billing,
    extraStorageBlocks: plan.kind === 'quote' ? 0 : blocks,
    currency,
    name,
    email,
    organisation,
    country,
    note,
    consentTerms,
    consentStartNow,
    consentNews,
    shownUsdCents: usdCents ?? -1,
  });

  const showProblems = (found: Partial<Record<OrderField, string>>, message: string | null): void => {
    setProblems(found);
    setFormProblem(message);
    // The summary takes focus, so a keyboard and a screen reader start at the list of what to fix.
    requestAnimationFrame(() => { summaryRef.current?.focus(); });
  };

  const submit = async (): Promise<void> => {
    setFormProblem(null);
    const checked = checkOrderInput(body(), catalogue);
    // Signed out, the address is filled in by signing in: check the rest first.
    const signedOutEmailOnly = !checked.ok && !isSignedIn() && Object.keys(checked.problems).every((k) => k === 'email');
    if (!checked.ok && !signedOutEmailOnly) { showProblems(checked.problems, null); return; }
    if (usdCents === null) { showProblems({ plan: 'Choose a plan.' }, null); return; }
    setProblems({});

    if (getAccountState().status === 'checking') await refreshAccount();
    if (!isSignedIn()) {
      keepDraft(draft());
      const ok = await requestSignIn({
        returnTo: addressFor(draft()),
        title: 'Sign in to order',
        note: 'Ordering needs an account, so we can add the plan to it. Your choices stay as they are.',
      });
      if (!ok) { setFormProblem('Sign in to place your order. Your choices are still here.'); return; }
      forgetDraft();
      const signedIn = getAccountState().account;
      if (signedIn !== null && email.trim() === '') setEmail(signedIn.email);
      // The person reads the form once more with their address in it, then sends it.
      setFormProblem(null);
      setStatusLine('You are signed in. Check your details, then place the order.');
      return;
    }

    setBusy(true);
    try {
      let token: string;
      try {
        // Only its own box, never the page's body, which the check empties (D-205).
        token = await turnstileToken(captchaHost.current);
      } catch {
        setFormProblem('We could not check that a person is sending this. Please try again.');
        return;
      }
      const result = await placeOrder(body(), token);
      if (result.ok) { onPlaced(result.data); return; }
      if (result.code === 'INVALID' && result.problems !== undefined) { showProblems(result.problems, null); return; }
      if (result.code === 'PRICE_CHANGED') {
        showProblems({}, 'The price has changed since this page opened. Reload the page to see the new price, then order again.');
        return;
      }
      showProblems({}, result.message);
    } finally {
      setBusy(false);
    }
  };

  const errorList = Object.entries(problems) as [OrderField, string][];
  const fieldId = (field: OrderField): string => `${id}-${field}`;
  const errorId = (field: OrderField): string => `${id}-${field}-error`;
  const fieldProps = (field: OrderField, hint?: string): Record<string, unknown> => ({
    id: fieldId(field),
    'aria-invalid': problems[field] !== undefined ? true : undefined,
    'aria-describedby': [hint, problems[field] !== undefined ? errorId(field) : undefined].filter(Boolean).join(' ') || undefined,
  });
  const quoteReady = typeof quote === 'object' && quote !== null ? quote : null;

  return (
    <section className="lp-wrap pr-hero of" aria-labelledby="order-title" data-order-form>
      <p className="lp-eyebrow">Order</p>
      <h1 id="order-title" className="lp-display lp-display--sm">Your order</h1>
      <p className="lp-lede">
        Orders are paid by bank transfer for now. Send this form and we email you a reference and how to pay; your plan starts as soon
        as the payment arrives. Nothing is charged by sending it.
      </p>

      <div ref={summaryRef} tabIndex={-1} className="of-summary-host" data-error-summary>
        {(errorList.length > 0 || formProblem !== null) && (
          <div className="of-errors" role="alert">
            <p className="of-errors-title">{errorList.length > 0 ? 'Please check these answers:' : formProblem}</p>
            {errorList.length > 0 && (
              <ul>
                {errorList.map(([field, text]) => <li key={field}><a href={`#${fieldId(field)}`}>{text}</a></li>)}
              </ul>
            )}
            {errorList.length > 0 && formProblem !== null && <p>{formProblem}</p>}
          </div>
        )}
      </div>
      <p className="of-status" role="status" data-order-status>{statusLine}</p>

      <form
        className="of-grid"
        noValidate
        onSubmit={(event) => { event.preventDefault(); void submit(); }}
      >
        <div className="of-main">
          <fieldset className="of-card" aria-describedby={problems.plan !== undefined ? errorId('plan') : undefined}>
            <legend className="of-legend">Plan</legend>
            {plan.kind === 'quote'
              ? (
                <div id={fieldId('plan')} tabIndex={-1} data-quote-plan>
                  {quote === 'loading' && <p className="of-note">Loading your quote…</p>}
                  {quote === 'missing' && <p className="of-note">This quote has expired or does not exist. Ask us for a new one.</p>}
                  {quoteReady !== null && (
                    <p className="of-quote">Custom team of {quoteReady.people}, {formatStorage(quoteReady.storageGb)}, billed {quoteReady.billing}, as quoted for you.</p>
                  )}
                </div>
              )
              : (
                <div className="of-options" role="radiogroup" aria-label="Plan" id={fieldId('plan')} tabIndex={-1}>
                  <PlanOption name={`${id}-plan`} value="pro" checked={plan.kind === 'pro'} onPick={() => { setPlan({ kind: 'pro' }); }}
                    title="Pro" detail={`For one person. ${formatStorage(catalogue.pro.storageGb)} storage.`} price={money(priceOf({ plan: 'pro', billing }, catalogue)?.totalCents ?? 0, currency, rates, billing)} />
                  {catalogue.teams.map((team) => (
                    <PlanOption key={team.seats} name={`${id}-plan`} value={`team-${String(team.seats)}`} checked={PLAN_KEY(plan) === `team-${String(team.seats)}`}
                      onPick={() => { setPlan({ kind: 'team', seats: team.seats }); }}
                      title={`Team of ${String(team.seats)}`} detail={`Pro for ${String(team.seats)} people, including you. ${formatStorage(team.storageGb)} shared.`}
                      price={money(priceOf({ plan: 'team', seats: team.seats, billing }, catalogue)?.totalCents ?? 0, currency, rates, billing)} />
                  ))}
                </div>
              )}
            {plan.kind !== 'quote' && start.asked.customSeats !== null && (
              <p className="of-note of-custom" data-custom-request>
                You asked about a team of {start.asked.customSeats}. We price teams of more than {largestTeam(catalogue)} for you. Send this form with the
                note below and we reply within one working day with a quote and its own order link; this order is then closed. Nothing is charged until you pay.
              </p>
            )}
            {plan.kind !== 'quote' && start.asked.customSeats === null && (
              <p className="of-note">
                More than {largestTeam(catalogue)} people? We price larger teams for you. Once we send you a quote link, you can order it here.
              </p>
            )}
            <FieldError id={errorId('plan')} text={problems.plan} />
          </fieldset>

          <fieldset className="of-card">
            <legend className="of-legend">Billing</legend>
            <div className="of-row">
              <div className="of-choices" role="radiogroup" aria-label="Billing" id={fieldId('billing')}>
                {(['monthly', 'yearly'] as const).map((b) => (
                  <label key={b} className="of-radio">
                    <input type="radio" name={`${id}-billing`} value={b} checked={billing === b} disabled={plan.kind === 'quote'}
                      onChange={() => { setBilling(b); plans.setBilling(b); }} data-order-billing={b} />
                    <span>{b === 'monthly' ? 'Monthly' : 'Yearly, 2 months free'}</span>
                  </label>
                ))}
              </div>
              <FieldError id={errorId('billing')} text={problems.billing} />
            </div>
            {plan.kind !== 'quote' && (
              <div className="of-field">
                <label htmlFor={fieldId('extraStorageBlocks')}>Extra storage</label>
                <select className="ui-field of-input" value={blocks} onChange={(e) => { setBlocks(Number(e.target.value)); }}
                  {...fieldProps('extraStorageBlocks', `${id}-storage-hint`)} data-order-storage>
                  {Array.from({ length: 21 }, (_, n) => (
                    <option key={n} value={n}>{n === 0 ? 'None' : `${formatStorage(n * catalogue.extraStorage.blockGb)} more`}</option>
                  ))}
                </select>
                <p id={`${id}-storage-hint`} className="of-hint">
                  {money(catalogue.extraStorage.monthlyCents, currency, rates, 'monthly')} for each {formatStorage(catalogue.extraStorage.blockGb)}.
                </p>
                <FieldError id={errorId('extraStorageBlocks')} text={problems.extraStorageBlocks} />
              </div>
            )}
            <div className="of-field">
              <label htmlFor={fieldId('currency')}>Currency</label>
              <select className="ui-field of-input" value={currency}
                onChange={(e) => { setChosenCurrency(e.target.value); plans.setCurrency(e.target.value); }}
                {...fieldProps('currency', `${id}-currency-hint`)} data-order-currency>
                {offered.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
              </select>
              <p id={`${id}-currency-hint`} className="of-hint">The price is set in US dollars. Other currencies use today's rate, fixed for 24 hours once you order.</p>
              <FieldError id={errorId('currency')} text={problems.currency} />
            </div>
          </fieldset>

          <fieldset className="of-card">
            <legend className="of-legend">Your details</legend>
            {account.status !== 'signed-in' && (
              <p className="of-signin" data-order-signed-out>
                Ordering needs an account. You will sign in when you place the order, and everything you have chosen stays here.
              </p>
            )}
            <TextField label="Name" field="name" value={name} onChange={setName} max={LIMITS.name} autoComplete="name" problems={problems} fieldProps={fieldProps} errorId={errorId} />
            <TextField label="Email" field="email" type="email" value={email} onChange={setEmail} max={LIMITS.email} autoComplete="email" problems={problems} fieldProps={fieldProps} errorId={errorId}
              hint={account.status === 'signed-in' ? 'From your account. Change it if the order emails should go elsewhere.' : 'We send the reference and how to pay here.'} hintId={`${id}-email-hint`} />
            <TextField label="Organisation (optional)" field="organisation" value={organisation} onChange={setOrganisation} max={LIMITS.organisation} autoComplete="organization" problems={problems} fieldProps={fieldProps} errorId={errorId} />
            <div className="of-field">
              <label htmlFor={fieldId('country')}>Country</label>
              <select className="ui-field of-input" value={country} onChange={(e) => { setCountry(e.target.value); }} autoComplete="country" {...fieldProps('country')} data-order-country>
                <option value="">Choose your country</option>
                {countries().map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </select>
              <FieldError id={errorId('country')} text={problems.country} />
            </div>
            <div className="of-field">
              <label htmlFor={fieldId('note')}>Note (optional)</label>
              <textarea className="ui-field of-input of-textarea" value={note} maxLength={LIMITS.note} rows={3}
                onChange={(e) => { setNote(e.target.value); }} {...fieldProps('note', `${id}-note-hint`)} data-order-note />
              <p id={`${id}-note-hint`} className="of-hint">Anything we should know: an invoice address, a purchase order number.</p>
              <FieldError id={errorId('note')} text={problems.note} />
            </div>
          </fieldset>

          <fieldset className="of-card" data-consent>
            <legend className="of-legend">Agreement</legend>
            <Consent field="consentTerms" checked={consentTerms} onChange={setConsentTerms} problems={problems} fieldProps={fieldProps} errorId={errorId} required>
              I agree to the <a href="/terms">Terms</a> and the <a href="/refunds">Refund policy</a>.
            </Consent>
            <Consent field="consentStartNow" checked={consentStartNow} onChange={setConsentStartNow} problems={problems} fieldProps={fieldProps} errorId={errorId} required>
              {CONSENT_TEXT.startNow}
            </Consent>
            <Consent id={`${id}-news`} checked={consentNews} onChange={setConsentNews} problems={problems} fieldProps={fieldProps} errorId={errorId}>
              {CONSENT_TEXT.news}
            </Consent>
          </fieldset>
        </div>

        <aside className="of-total of-card" aria-labelledby={`${id}-total`} data-order-total>
          <h2 id={`${id}-total`} className="of-legend">Total</h2>
          <Total usdCents={usdCents} currency={currency} rates={rates} billing={billing} storageGb={storageGb} />
          <div ref={captchaHost} data-captcha className="of-captcha" />
          <button type="submit" className="ui-btn ui-btn--primary lp-cta of-submit" disabled={busy || usdCents === null} data-place-order>
            {busy ? 'Sending…' : account.status === 'signed-in' ? 'Place order' : 'Sign in and place order'}
          </button>
          <p className="of-hint">Nothing is charged now. You pay by bank transfer once you have the reference.</p>
          {rates !== null && currency !== BASE_CURRENCY && (
            <p className="of-hint">
              <a href={RATES_ATTRIBUTION.href} target="_blank" rel="noopener noreferrer">{RATES_ATTRIBUTION.text}</a>
            </p>
          )}
        </aside>
      </form>
    </section>
  );
}

function money(usdCents: number, currency: string, rates: Rates | null, billing: Billing): string {
  const price = formatPrice(usdCents, currency, rates);
  return `${price.approximate ? 'about ' : ''}${price.text} ${billing === 'yearly' ? 'a year' : 'a month'}`;
}

function PlanOption({ name, value, checked, onPick, title, detail, price }: {
  readonly name: string; readonly value: string; readonly checked: boolean; readonly onPick: () => void;
  readonly title: string; readonly detail: string; readonly price: string;
}): React.JSX.Element {
  return (
    <label className={`of-plan${checked ? ' is-on' : ''}`} data-order-plan={value}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onPick} />
      <span className="of-plan-text">
        <span className="of-plan-title">{title}</span>
        <span className="of-plan-detail">{detail}</span>
      </span>
      <span className="of-plan-price">{price}</span>
    </label>
  );
}

type FieldKit = {
  readonly problems: Partial<Record<OrderField, string>>;
  readonly fieldProps: (field: OrderField, hint?: string) => Record<string, unknown>;
  readonly errorId: (field: OrderField) => string;
};

function FieldError({ id, text }: { readonly id: string; readonly text: string | undefined }): React.JSX.Element | null {
  if (text === undefined) return null;
  return <p id={id} className="of-error" data-field-error>{text}</p>;
}

function TextField({ label, field, value, onChange, max, type = 'text', autoComplete, hint, hintId, problems, fieldProps, errorId }: FieldKit & {
  readonly label: string; readonly field: OrderField; readonly value: string; readonly onChange: (value: string) => void; readonly max: number;
  readonly type?: string; readonly autoComplete: string; readonly hint?: string; readonly hintId?: string;
}): React.JSX.Element {
  const props = fieldProps(field, hint !== undefined ? hintId : undefined);
  return (
    <div className="of-field">
      <label htmlFor={props['id'] as string}>{label}</label>
      <input className="ui-field of-input" type={type} value={value} maxLength={max} autoComplete={autoComplete} spellCheck={type === 'email' ? false : undefined}
        onChange={(e) => { onChange(e.target.value); }} {...props} data-order-field={field} />
      {hint !== undefined && <p id={hintId} className="of-hint">{hint}</p>}
      <FieldError id={errorId(field)} text={problems[field]} />
    </div>
  );
}

function Consent({ field, id, checked, onChange, required = false, children, problems, fieldProps, errorId }: FieldKit & {
  readonly field?: OrderField; readonly id?: string; readonly checked: boolean; readonly onChange: (on: boolean) => void;
  readonly required?: boolean; readonly children: ReactNode;
}): React.JSX.Element {
  const props = field === undefined ? { id } : fieldProps(field);
  return (
    <div className="of-consent">
      <input type="checkbox" checked={checked} required={required} aria-required={required || undefined}
        onChange={(e) => { onChange(e.target.checked); }} {...props} data-consent-box={field ?? 'consentNews'} />
      <label htmlFor={props['id'] as string}>
        {children}
        {required ? <span className="of-required"> (required)</span> : <span className="of-optional"> (optional)</span>}
      </label>
      {field !== undefined && <FieldError id={errorId(field)} text={problems[field]} />}
    </div>
  );
}

function Total({ usdCents, currency, rates, billing, storageGb }: {
  readonly usdCents: number | null; readonly currency: string; readonly rates: Rates | null; readonly billing: Billing; readonly storageGb: number | null;
}): React.JSX.Element {
  if (usdCents === null) return <p className="of-note">Choose a plan to see the total.</p>;
  const local = formatPrice(usdCents, currency, rates);
  const usd = formatPrice(usdCents, BASE_CURRENCY, null).text;
  const per = billing === 'yearly' ? 'a year' : 'a month';
  return (
    <div data-total-usd-cents={usdCents} data-order-summary>
      <p className="of-amount" aria-live="polite">
        {local.approximate && <span className="sr-only">about </span>}
        {local.approximate && <span aria-hidden>≈ </span>}
        <span data-total-local>{local.text}</span> <span className="of-per">{per}</span>
      </p>
      {local.approximate && (
        <p className="of-usd" data-total-binding>
          <strong>{usd} {per}</strong> in US dollars is the price you pay. The {currencyInfo(currency)?.name ?? currency} amount is approximate.
        </p>
      )}
      {!local.approximate && <p className="of-usd" data-total-binding>In US dollars.</p>}
      {storageGb !== null && <p className="of-hint">{formatStorage(storageGb)} cloud storage in all.</p>}
    </div>
  );
}
