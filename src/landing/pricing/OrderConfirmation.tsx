import { useEffect, useState } from 'react';
import { useAccount } from '@/account/account';
import { requestSignIn } from '@/account/signIn';
import { fetchOrder, type PublicOrder, type PublicPayment } from '@/orders/api';
import { ORDER_VALID_DAYS, STATUS_NAMES, orderPayableUntil, planLabel } from '@/orders/order';
import { formatStorage } from '@/plans/catalogue';
import { BASE_CURRENCY, currencyInfo, formatMoney } from '@/plans/currency';
import { OpenStudio } from '../Landing';
import { OrderNotFound } from './OrderNotFound';

/**
 * An order once placed (D-190): its reference, what it costs, and how to
 * pay. Until the owner has set the real bank details, the page says they
 * follow by email: a buyer never sees a made-up account number.
 */

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function usd(cents: number): string {
  return formatMoney(cents / 100, BASE_CURRENCY);
}

export function OrderConfirmation({ reference, known }: {
  readonly reference: string;
  readonly known: { readonly order: PublicOrder; readonly payment: PublicPayment } | null;
}): React.JSX.Element {
  const account = useAccount();
  const [loaded, setLoaded] = useState<{ order: PublicOrder; payment: PublicPayment } | null>(known);
  const [problem, setProblem] = useState<string | null>(null);
  // The server has no order with this reference on this account (D-231).
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (known !== null || account.status !== 'signed-in') return undefined;
    let alive = true;
    void fetchOrder(reference).then((result) => {
      if (!alive) return;
      if (result.ok) setLoaded(result.data);
      else if (result.status === 404) setMissing(true);
      else setProblem(result.message);
    });
    return () => { alive = false; };
  }, [reference, known, account.status]);

  if (loaded === null && missing) return <OrderNotFound reference={reference} />;
  if (loaded === null) {
    return (
      <section className="lp-wrap pr-hero of" aria-labelledby="order-title" data-order-confirmation="pending">
        <p className="lp-eyebrow">Order {reference}</p>
        <h1 id="order-title" className="lp-display lp-display--sm">Your order</h1>
        {account.status === 'signed-out' && (
          <>
            <p className="lp-lede">Sign in with the account that placed this order to see it.</p>
            <button type="button" className="ui-btn ui-btn--primary lp-cta" onClick={() => { void requestSignIn({ returnTo: `/order?ref=${encodeURIComponent(reference)}` }); }}>Sign in</button>
          </>
        )}
        {problem !== null && <p className="of-errors" role="alert">{problem}</p>}
        {account.status !== 'signed-out' && problem === null && <p className="of-note" role="status">Loading your order…</p>}
      </section>
    );
  }

  const { order, payment } = loaded;
  const per = order.billing === 'yearly' ? 'a year' : 'a month';
  const local = order.currency === BASE_CURRENCY ? null : formatMoney(order.currencyAmount, order.currency);
  const awaiting = order.status === 'awaiting-payment';
  const payAmount = payment.currency === order.currency ? formatMoney(order.currencyAmount, order.currency) : usd(order.usdCents);

  return (
    <section className="lp-wrap pr-hero of" aria-labelledby="order-title" data-order-confirmation={order.status}>
      <p className="lp-eyebrow">Order {order.reference}</p>
      <h1 id="order-title" className="lp-display lp-display--sm">
        {awaiting ? 'Thank you. Your order is saved.' : `Your order is ${STATUS_NAMES[order.status].toLowerCase()}.`}
      </h1>
      {awaiting && (
        <p className="lp-lede">
          We have emailed the details to <strong>{order.buyerEmail}</strong>. Your plan starts as soon as your payment arrives, and we
          email you when it is active. Nothing has been charged.
        </p>
      )}

      <div className="of-confirm">
        <div className="of-card">
          <h2 className="of-legend">Reference</h2>
          <p className="of-reference" data-order-reference>{order.reference}</p>
          <p className="of-hint">Write this as the payment reference, so we can match your payment to your order.</p>
          <dl className="of-facts">
            <div><dt>Plan</dt><dd>{planLabel(order.plan, order.seats, order.custom)}, billed {order.billing}</dd></div>
            <div><dt>Storage</dt><dd>{formatStorage(order.storageGb)}</dd></div>
            <div><dt>Price</dt><dd data-order-usd>{usd(order.usdCents)} {per}, in US dollars</dd></div>
            {local !== null && <div><dt>In {currencyInfo(order.currency)?.name ?? order.currency}</dt><dd data-order-local>{local}, fixed for 24 hours</dd></div>}
            <div><dt>Status</dt><dd data-order-status-text>{STATUS_NAMES[order.status]}</dd></div>
            {awaiting && <div><dt>Pay by</dt><dd>{day.format(orderPayableUntil(order.createdAt))} ({ORDER_VALID_DAYS} days)</dd></div>}
            {order.periodEndsAt !== null && order.status === 'paid' && <div><dt>Runs until</dt><dd>{day.format(order.periodEndsAt)}</dd></div>}
          </dl>
        </div>

        {awaiting && (
          <div className="of-card" data-payment-details={payment.ready ? 'ready' : 'to-follow'}>
            <h2 className="of-legend">How to pay</h2>
            {payment.ready
              ? (
                <>
                  <p>Pay <strong>{payAmount}</strong> by bank transfer to this account:</p>
                  <dl className="of-facts">
                    {payment.lines.map((line) => <div key={line.label}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}
                    <div><dt>Reference</dt><dd>{order.reference}</dd></div>
                  </dl>
                </>
              )
              : <p data-details-to-follow>{payment.message}</p>}
            {order.plan === 'team' && <p className="of-hint">Once it is paid, invite your team from <a href="/team">your team page</a>.</p>}
          </div>
        )}
      </div>

      <div className="lp-actions">
        <a href="/pricing" className="ui-btn ui-btn--secondary lp-cta">Back to plans</a>
        {order.plan === 'team' && order.status === 'paid' ? <a href="/team" className="ui-btn ui-btn--primary lp-cta">Invite your team</a> : <OpenStudio />}
      </div>
    </section>
  );
}
