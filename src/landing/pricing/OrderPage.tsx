import { useEffect, useMemo } from 'react';
import { customFromCents, priceOf, teamBundle, type Billing, type OrderChoice } from '@/plans/catalogue';
import { BASE_CURRENCY, formatPrice } from '@/plans/currency';
import { Footer, Header, OpenStudio } from '../Landing';
import { usePlans } from './usePlans';
import '../landing.css';
import './pricing.css';

/**
 * `/order` (D-188): where the pricing page's order buttons go, until the
 * order form arrives (D-190) and takes this page's place. It repeats the
 * choice, in US dollars and in the visitor's currency, and says plainly that
 * orders are confirmed by hand for now. It takes no details and sends
 * nothing.
 */

type Asked =
  | { readonly kind: 'priced'; readonly choice: OrderChoice; readonly name: string }
  | { readonly kind: 'custom'; readonly seats: number; readonly billing: Billing }
  | { readonly kind: 'unknown' };

function readChoice(search: string): Asked {
  const params = new URLSearchParams(search);
  const billing: Billing = params.get('billing') === 'yearly' ? 'yearly' : 'monthly';
  const plan = params.get('plan');
  const seats = Number(params.get('seats'));
  if (plan === 'pro') return { kind: 'priced', choice: { plan: 'pro', billing }, name: 'Pro' };
  if (plan === 'team' && Number.isInteger(seats) && seats > 0) {
    if (params.get('custom') === '1' || teamBundle(seats) === null) return { kind: 'custom', seats, billing };
    return { kind: 'priced', choice: { plan: 'team', seats, billing }, name: `Team of ${seats}` };
  }
  return { kind: 'unknown' };
}

export function OrderPage(): React.JSX.Element {
  const plans = usePlans();
  const asked = useMemo(() => readChoice(location.search), []);
  useEffect(() => { document.title = 'Your order · Q Motion Studio'; }, []);
  const { catalogue, rates } = plans.payload;
  const currency = new URLSearchParams(location.search).get('currency') ?? plans.currency;

  let summary: React.JSX.Element | null = null;
  if (asked.kind === 'priced') {
    const priced = priceOf(asked.choice, catalogue);
    if (priced) {
      const local = formatPrice(priced.totalCents, currency, rates);
      summary = (
        <dl className="pr-summary" data-order-summary>
          <div><dt>Plan</dt><dd>{asked.name}</dd></div>
          <div><dt>Billing</dt><dd>{asked.choice.billing === 'yearly' ? 'Yearly (two months free)' : 'Monthly'}</dd></div>
          <div><dt>Price</dt><dd>{formatPrice(priced.totalCents, BASE_CURRENCY, null).text} {asked.choice.billing === 'yearly' ? 'a year' : 'a month'}{local.approximate && <>, about {local.text}</>}</dd></div>
        </dl>
      );
    }
  } else if (asked.kind === 'custom') {
    summary = (
      <dl className="pr-summary" data-order-summary>
        <div><dt>Plan</dt><dd>Team of {asked.seats}, priced for you</dd></div>
        <div><dt>From</dt><dd>{formatPrice(customFromCents(asked.seats, asked.billing, catalogue), BASE_CURRENCY, null).text} {asked.billing === 'yearly' ? 'a year' : 'a month'}</dd></div>
      </dl>
    );
  }

  return (
    <div className="lp pr" data-order-page>
      <a href="#main" className="lp-skip">Skip to content</a>
      <Header page="order" />
      <main id="main" tabIndex={-1}>
        <section className="lp-wrap pr-hero pr-order" aria-labelledby="order-title">
          <p className="lp-eyebrow">Your order</p>
          <h1 id="order-title" className="lp-display lp-display--sm">The order form is on its way.</h1>
          <p className="lp-lede">
            Orders are confirmed by hand until online payment arrives. The form to send one opens on this page soon.
            Nothing has been ordered or charged.
          </p>
          {summary}
          <div className="lp-actions">
            <a href="/pricing" className="ui-btn ui-btn--secondary lp-cta">Back to plans</a>
            <OpenStudio />
          </div>
        </section>
      </main>
      <Footer page="order" />
    </div>
  );
}
