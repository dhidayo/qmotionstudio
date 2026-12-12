import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { getLimits } from '@/entitlements';
import { getAccountState, isSignedIn, refreshAccount, useAccount } from '@/account/account';
import { requestSignIn } from '@/account/signIn';
import { startTrial, type TrialStart } from '@/plans/api';
import {
  customFromCents, customStorageGb, extraStorageCents, forBilling, formatStorage, largestTeam, perPersonCents,
  yearlySavingCents, type Billing, type Catalogue, type TeamBundle,
} from '@/plans/catalogue';
import { BASE_CURRENCY, RATES_ATTRIBUTION, availableCurrencies, formatPrice, type Rates } from '@/plans/currency';
import { TRIAL_STORAGE_GB } from '@/plans/limits';
import { TRIAL_DAYS } from '@/plans/trial';
import { setTrialStatus } from '@/plans/trialNotice';
import { SignInNotice } from '@/ui/shell/LegalLinks';
import { Footer, OpenStudio, durationWords } from '../Landing';
import { orderHref, usePlans } from './usePlans';
import '../landing.css';
import './pricing.css';
import { BRAND } from '@/brand';
import { SiteHeader } from './SiteHeader';

/**
 * The pricing page, `/pricing` (D-188), in the landing page's look (D-174).
 *
 * Free, Pro and Team, monthly or yearly, in the visitor's currency at
 * today's rate. Every line is something the studio does today, or says
 * "Coming soon": cloud storage, posting, results and the inbox, and the
 * team's shared spaces are not built yet. Ordering is by hand until online
 * payment arrives (D-190), and the order buttons say where they go.
 */

const CUSTOM = 'custom';
type TeamChoice = number | typeof CUSTOM;

export function PricingPage(): React.JSX.Element {
  const plans = usePlans();
  const { catalogue, rates, ratesStale } = plans.payload;
  useEffect(() => { document.title = `Pricing · ${BRAND.name}`; }, []);

  return (
    <div className="lp pr" data-pricing data-pricing-loaded={plans.loaded ? 'true' : 'false'}>
      <a href="#main" className="lp-skip">Skip to content</a>
      <SiteHeader page="pricing" />
      <main id="main" tabIndex={-1}>
        <section className="lp-wrap pr-hero" aria-labelledby="pricing-title">
          <p className="lp-eyebrow">Pricing</p>
          <h1 id="pricing-title" className="lp-display lp-display--sm">Start free. Go Pro when you are ready.</h1>
          <p className="lp-lede">
            Free for as long as you like. Pro removes the watermark and lifts the limits, with a {TRIAL_DAYS}-day free
            trial and no card. Teams get Pro for everyone on one bill.
          </p>
          <Controls plans={plans} />
        </section>

        <section className="lp-wrap pr-plans" aria-label="Plans">
          <FreeCard catalogue={catalogue} currency={plans.currency} rates={rates} billing={plans.billing} />
          <ProCard catalogue={catalogue} currency={plans.currency} rates={rates} billing={plans.billing} />
          <TeamCard catalogue={catalogue} currency={plans.currency} rates={rates} billing={plans.billing} />
        </section>

        <section className="lp-wrap pr-notes" aria-label="About these prices">
          {/* The account menu's "Stored in your account" comes here (D-205). */}
          <p id="storage">
            <strong>More storage?</strong> Add {money(catalogue.extraStorage.monthlyCents, plans.currency, rates)} per{' '}
            {formatStorage(catalogue.extraStorage.blockGb)} a month
            {plans.billing === 'yearly' && <>, or {money(extraStorageCents(1, 'yearly', catalogue), plans.currency, rates)} a year</>}.{' '}
            <Soon />
          </p>
          <RatesNote currency={plans.currency} rates={rates} stale={ratesStale} />
        </section>

        <Faq catalogue={catalogue} />
      </main>
      <Footer page="pricing" />
    </div>
  );
}

/* ── Prices ───────────────────────────────────────────────────────────────── */

function money(usdCents: number, currency: string, rates: Rates | null): string {
  const price = formatPrice(usdCents, currency, rates);
  return price.approximate ? `about ${price.text}` : price.text;
}

function per(billing: Billing): string {
  return billing === 'yearly' ? 'a year' : 'a month';
}

/** A plan's price, large, with US dollars beneath where it is shown in another currency. */
function Price({ usdCents, currency, rates, billing, suffix }: { usdCents: number; currency: string; rates: Rates | null; billing: Billing; suffix?: string }): React.JSX.Element {
  // Nothing is nothing in any currency: no "about", and no dollars beneath.
  const price = usdCents === 0 ? { ...formatPrice(0, currency, rates), approximate: false } : formatPrice(usdCents, currency, rates);
  const usd = formatPrice(usdCents, BASE_CURRENCY, null).text;
  return (
    <div className="pr-price" data-price>
      <p className="pr-amount">
        {price.approximate && <span className="pr-approx" aria-hidden>≈</span>}
        {price.approximate && <span className="sr-only">about </span>}
        <span data-amount>{price.text}</span>
        <span className="pr-period"> {suffix ?? per(billing)}</span>
      </p>
      {price.approximate && <p className="pr-usd">{usd} in US dollars</p>}
    </div>
  );
}

function Soon(): React.JSX.Element {
  return <span className="pr-soon">Coming soon</span>;
}

type Feature = { readonly text: ReactNode; readonly soon?: boolean };

function Features({ items, label }: { items: readonly Feature[]; label: string }): React.JSX.Element {
  return (
    <ul className="pr-features" aria-label={label}>
      {items.map((item, i) => (
        <li key={i} className={item.soon === true ? 'is-soon' : undefined}>
          <span>{item.text}</span>
          {item.soon === true && <> <Soon /></>}
        </li>
      ))}
    </ul>
  );
}

/* ── Billing and currency ────────────────────────────────────────────────── */

function Controls({ plans }: { plans: ReturnType<typeof usePlans> }): React.JSX.Element {
  const offered = availableCurrencies(plans.payload.rates);
  return (
    <div className="pr-controls">
      <fieldset className="pr-billing">
        <legend className="sr-only">Billing</legend>
        {(['monthly', 'yearly'] as const).map((billing) => (
          <label key={billing} className={plans.billing === billing ? 'is-on' : undefined}>
            <input
              type="radio"
              name="billing"
              value={billing}
              checked={plans.billing === billing}
              onChange={() => { plans.setBilling(billing); }}
              data-billing={billing}
            />
            {billing === 'monthly' ? 'Monthly' : <>Yearly <span className="pr-save">2 months free</span></>}
          </label>
        ))}
      </fieldset>
      {offered.length > 1 ? (
        <label className="pr-currency">
          <span>Currency</span>
          <select value={plans.currency} onChange={(event) => { plans.setCurrency(event.target.value); }} data-currency>
            {offered.map((c) => <option key={c.code} value={c.code}>{c.code}, {c.name}</option>)}
          </select>
        </label>
      ) : (
        <p className="pr-currency pr-currency--usd">Prices in US dollars</p>
      )}
    </div>
  );
}

function RatesNote({ currency, rates, stale }: { currency: string; rates: Rates | null; stale: boolean }): React.JSX.Element | null {
  if (rates === null) return null;
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(rates.updatedAt);
  return (
    <p className="pr-rates" data-rates-note>
      {currency !== BASE_CURRENCY && (
        <>Prices in other currencies are approximate and use today’s rate. The rate is fixed for 24 hours when you place an order.{' '}</>
      )}
      {stale ? <>These are the last rates we have, from {day}.</> : <>Rates from {day}.</>}{' '}
      <a href={RATES_ATTRIBUTION.href} rel="noopener" target="_blank">
        {RATES_ATTRIBUTION.text}<span className="sr-only"> (opens in a new tab)</span>
      </a>
    </p>
  );
}

/* ── The plans ───────────────────────────────────────────────────────────── */

type CardProps = { catalogue: Catalogue; currency: string; rates: Rates | null; billing: Billing };

function FreeCard({ catalogue, currency, rates, billing }: CardProps): React.JSX.Element {
  // Today's limits, from the entitlements themselves (src/plans/limits.ts holds the same).
  const video = getLimits('free', 'motionAd');
  const image = getLimits('free', 'showcase');
  return (
    <article className="pr-card" aria-labelledby="plan-free" data-plan="free">
      <h2 id="plan-free" className="pr-name">Free</h2>
      <p className="pr-for">To try things out and make the odd post.</p>
      <Price usdCents={0} currency={currency} rates={rates} billing={billing} suffix="for as long as you like" />
      <p className="pr-storage">{formatStorage(catalogue.free.storageGb)} cloud storage <Soon /></p>
      <OpenStudio tone="ink" className="pr-cta" />
      <Features
        label="Free includes"
        items={[
          { text: 'Every free design, in Image and Video' },
          { text: `Videos up to ${durationWords(video.maxDurationMs)}` },
          { text: `Pictures up to ${image.maxImageShortEdge} pixels on the short side` },
          { text: 'A small watermark on what you export' },
        ]}
      />
    </article>
  );
}

function ProCard({ catalogue, currency, rates, billing }: CardProps): React.JSX.Element {
  const cents = forBilling(catalogue.pro.monthlyCents, billing, catalogue);
  const pro = getLimits('pro', 'motionAd');
  return (
    <article className="pr-card pr-card--pro" aria-labelledby="plan-pro" data-plan="pro">
      <p className="pr-badge">{TRIAL_DAYS}-day free trial</p>
      <h2 id="plan-pro" className="pr-name">Pro</h2>
      <p className="pr-for">For people who post often and want it to look their own.</p>
      <Price usdCents={cents} currency={currency} rates={rates} billing={billing} />
      {billing === 'yearly' && (
        <p className="pr-saving">You save {money(yearlySavingCents(catalogue.pro.monthlyCents, catalogue), currency, rates)} against paying monthly.</p>
      )}
      <p className="pr-storage">{formatStorage(catalogue.pro.storageGb)} cloud storage <Soon /></p>
      <TrialButton />
      <a href={orderHref({ plan: 'pro', billing, currency })} className="ui-btn ui-btn--secondary lp-cta pr-cta" data-order="pro">
        Order Pro
      </a>
      <Features
        label="Pro includes"
        items={[
          { text: 'No watermark' },
          { text: `Full-length videos, up to ${durationWords(pro.maxDurationMs)}` },
          { text: 'Full export quality: pictures up to 4K' },
          { text: 'Pro designs, and your own video clips' },
          { text: 'Cloud save', soon: true },
          { text: 'Post straight to your social accounts', soon: true },
          { text: 'Results and inbox', soon: true },
        ]}
      />
    </article>
  );
}

function TrialButton(): React.JSX.Element {
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; result: TrialStart }>({ kind: 'idle' });

  const start = async (): Promise<void> => {
    // The account may still be on its way from the server: wait for it rather than ask to sign in twice.
    if (getAccountState().status === 'checking') await refreshAccount();
    // Signing in first where nobody is (D-187's sign-in sheet).
    if (!isSignedIn() && !await requestSignIn()) return;
    setState({ kind: 'busy' });
    const result = await startTrial();
    // The studio's plan follows at once (D-189): Pro, without the watermark.
    if (result.ok) setTrialStatus(result.status);
    setState({ kind: 'done', result });
  };

  const result = state.kind === 'done' ? state.result : null;
  // Signed out, the sign-in sheet shows the notice first; signed in, it is here, by the button (docs/legal/form-consents.md).
  const signedIn = useAccount().status === 'signed-in';
  return (
    <div className="pr-trial">
      <button
        type="button"
        className="ui-btn ui-btn--primary lp-cta pr-cta"
        data-start-trial
        disabled={state.kind === 'busy' || result?.ok === true}
        onClick={() => { void start(); }}
      >
        {state.kind === 'busy' ? 'Starting your trial…' : `Start ${TRIAL_DAYS}-day free trial`}
      </button>
      <p className="pr-fine">No card needed. Back to Free by itself after {TRIAL_DAYS} days.</p>
      {signedIn && result?.ok !== true && <SignInNotice className="pr-fine" />}
      <p className="pr-trial-result" role="status" data-trial-result={result ? (result.ok ? 'started' : result.reason) : undefined}>
        {result && trialMessage(result)}
      </p>
    </div>
  );
}

function trialMessage(result: TrialStart): string {
  if (result.ok) {
    if (result.status.state !== 'active') return 'Your Pro trial has started.';
    const day = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(result.status.endsAt);
    return `Your Pro trial has started. It ends on ${day}. Open the studio to use it.`;
  }
  switch (result.reason) {
    case 'signed-out': return 'Sign in to start your free trial.';
    case 'already-paid': return 'Your account already has a paid plan.';
    case 'trial-used': return 'This account has already had its free trial. You can order Pro below.';
    case 'unavailable': return 'Trials start once accounts are live. Nothing has changed on your account.';
  }
}

function TeamCard({ catalogue, currency, rates, billing }: CardProps): React.JSX.Element {
  const [choice, setChoice] = useState<TeamChoice>(catalogue.teams[0]?.seats ?? CUSTOM);
  const [customSeats, setCustomSeats] = useState(largestTeam(catalogue) + 10);
  const bundle: TeamBundle | null = choice === CUSTOM ? null : catalogue.teams.find((t) => t.seats === choice) ?? null;
  const minCustom = largestTeam(catalogue) + 1;
  const seats = Math.max(minCustom, Math.floor(customSeats) || minCustom);

  return (
    <article className="pr-card" aria-labelledby="plan-team" data-plan="team">
      <h2 id="plan-team" className="pr-name">Team</h2>
      <p className="pr-for">Pro for everyone, on one bill, with storage to share.</p>
      <TeamSize catalogue={catalogue} currency={currency} rates={rates} billing={billing} choice={choice} onChoose={setChoice} />
      {bundle ? (
        <>
          <Price usdCents={forBilling(bundle.monthlyCents, billing, catalogue)} currency={currency} rates={rates} billing={billing} />
          <p className="pr-per" data-per-person>
            {money(perPersonCents(bundle, billing, catalogue), currency, rates)} a person {per(billing)}, for {bundle.seats} people
          </p>
          <p className="pr-storage">{formatStorage(bundle.storageGb)} cloud storage, shared <Soon /></p>
          <a href={orderHref({ plan: 'team', billing, currency, seats: bundle.seats })} className="ui-btn lp-cta lp-cta--ink pr-cta" data-order="team">
            Order Team of {bundle.seats}
          </a>
        </>
      ) : (
        <>
          <div className="pr-price">
            <p className="pr-amount pr-amount--from">
              From <span data-amount>{money(forBilling(catalogue.custom.perPersonCentsFrom, billing, catalogue), currency, rates)}</span>
              <span className="pr-period"> a person {per(billing)}</span>
            </p>
          </div>
          <label className="pr-seats">
            <span>How many people?</span>
            <input
              type="number"
              inputMode="numeric"
              min={minCustom}
              step={1}
              value={customSeats}
              onChange={(event) => { setCustomSeats(Number(event.target.value)); }}
              data-custom-seats
            />
          </label>
          <p className="pr-per" data-per-person>
            {seats} people from {money(customFromCents(seats, billing, catalogue), currency, rates)} {per(billing)}, with{' '}
            {formatStorage(catalogue.custom.storageGbPerPerson)} each ({formatStorage(customStorageGb(seats, catalogue))} shared).
            We price it for you.
          </p>
          <a href={orderHref({ plan: 'team', billing, currency, seats, custom: true })} className="ui-btn lp-cta lp-cta--ink pr-cta" data-order="custom">
            Ask for a price
          </a>
        </>
      )}
      <Features
        label="Team includes"
        items={[
          { text: 'Pro for every member' },
          { text: 'One bill' },
          { text: 'Members managed by the team owner' },
          { text: 'Team spaces', soon: true },
          { text: 'A shared brand kit', soon: true },
          { text: 'A shared inbox', soon: true },
          { text: 'Client review', soon: true },
        ]}
      />
    </article>
  );
}

/**
 * The team's size: a button that opens a list of the bundles, each with its
 * price, as radio buttons (arrow keys move between them). Escape, or the
 * button again, closes it.
 */
function TeamSize({ catalogue, currency, rates, billing, choice, onChoose }: CardProps & { choice: TeamChoice; onChoose: (c: TeamChoice) => void }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useId();
  const label = choice === CUSTOM ? `More than ${largestTeam(catalogue)} people` : `${choice} people`;

  return (
    <div className="pr-size">
      <button
        ref={button}
        type="button"
        className="pr-size-button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => { setOpen((o) => !o); }}
        data-team-size
      >
        <span className="pr-size-label">Team size</span>
        <span className="pr-size-value">{label}</span>
        <svg aria-hidden width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="pr-chevron">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <fieldset
          id={panel}
          className="pr-size-list"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            setOpen(false);
            button.current?.focus();
          }}
        >
          <legend className="sr-only">Team size</legend>
          {catalogue.teams.map((bundle) => (
            <label key={bundle.seats} className={choice === bundle.seats ? 'is-on' : undefined}>
              <input type="radio" name="team-size" checked={choice === bundle.seats} onChange={() => { onChoose(bundle.seats); }} data-team-option={bundle.seats} />
              <span className="pr-opt-name">{bundle.seats} people</span>
              <span className="pr-opt-price">
                {money(forBilling(bundle.monthlyCents, billing, catalogue), currency, rates)} {per(billing)}
                <span className="pr-opt-each"> · {money(perPersonCents(bundle, billing, catalogue), currency, rates)} a person · {formatStorage(bundle.storageGb)}</span>
              </span>
            </label>
          ))}
          <label className={choice === CUSTOM ? 'is-on' : undefined}>
            <input type="radio" name="team-size" checked={choice === CUSTOM} onChange={() => { onChoose(CUSTOM); }} data-team-option="custom" />
            <span className="pr-opt-name">Custom</span>
            <span className="pr-opt-price">
              More than {largestTeam(catalogue)} people
              <span className="pr-opt-each"> · from {money(catalogue.custom.perPersonCentsFrom, currency, rates)} a person a month · {formatStorage(catalogue.custom.storageGbPerPerson)} each</span>
            </span>
          </label>
        </fieldset>
      )}
    </div>
  );
}

/* ── Questions ───────────────────────────────────────────────────────────── */

function Faq({ catalogue }: { catalogue: Catalogue }): React.JSX.Element {
  const usd = (cents: number): string => formatPrice(cents, BASE_CURRENCY, null).text;
  return (
    <section className="lp-section lp-wrap pr-faq" aria-labelledby="faq-title">
      <h2 id="faq-title" className="lp-h2">Questions.</h2>
      <div className="pr-faq-list" data-faq>
        <details>
          <summary><h3>How does the free trial work?</h3></summary>
          <p>
            Tap Start {TRIAL_DAYS}-day free trial on Pro. If you are not signed in, you sign in first. You get everything
            in Pro for {TRIAL_DAYS} days, with {TRIAL_STORAGE_GB} GB of cloud storage, and no card is needed.
          </p>
          <p>
            On day 5 we remind you, by email and in the studio, that it ends in two days, with a link to order Pro. When it
            ends, your account goes back to Free by itself and nothing is charged. Each account, and each email address,
            can have one trial. There are no team trials.
          </p>
        </details>
        <details>
          <summary><h3>What happens to my files when a trial ends?</h3></summary>
          <p>
            If you have more than Free’s {formatStorage(catalogue.free.storageGb)} stored, your files stay readable for 30
            days, but new uploads wait until you upgrade. Cloud storage itself is coming soon.
          </p>
        </details>
        <details>
          <summary><h3>Which currency are the prices in?</h3></summary>
          <p>
            Prices are set in US dollars. Prices in other currencies are approximate and use today’s rate, which we check
            once a day. The rate is fixed for 24 hours when you place an order.
          </p>
        </details>
        <details>
          <summary><h3>How does ordering work for now?</h3></summary>
          <p>
            Orders are confirmed by hand until online payment arrives. Choose a plan and send your order, and we confirm it
            with you, with the price fixed in your currency.
          </p>
        </details>
        <details>
          <summary><h3>What does yearly billing save?</h3></summary>
          <p>You pay for {catalogue.yearly.monthsCharged} months and get 12. Pro is {usd(forBilling(catalogue.pro.monthlyCents, 'yearly', catalogue))} a year instead of {usd(catalogue.pro.monthlyCents * 12)}.</p>
        </details>
        <details>
          <summary><h3>How do teams work?</h3></summary>
          <p>
            A team is Pro for every member, on one bill. The team owner adds and removes members, and the storage is shared.
            For more than {largestTeam(catalogue)} people we price it for you, from {usd(catalogue.custom.perPersonCentsFrom)} a
            person a month with {formatStorage(catalogue.custom.storageGbPerPerson)} each.
          </p>
        </details>
        <details>
          <summary><h3>What is coming soon?</h3></summary>
          <p>
            Cloud save and storage, posting straight to your social accounts, results and an inbox. For teams: team spaces, a
            shared brand kit, a shared inbox and client review. Each is marked Coming soon until it is ready.
          </p>
        </details>
      </div>
    </section>
  );
}
