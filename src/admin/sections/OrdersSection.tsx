import { useCallback, useEffect, useId, useState } from 'react';
import type { UserRow } from '../../../server/adminData';
import type { AuditRecord } from '../../../server/audit';
import type { OrderListRow, OrderRecord } from '../../../server/orders/db';
import type { Team } from '../../../server/orders/team';
import { ROLE_LABELS } from '@/orders/teamRoles';
import { ORDER_STATUSES, STATUS_NAMES, countryName, planLabel, type OrderStatus } from '@/orders/order';
import { formatStorage } from '@/plans/catalogue';
import { BASE_CURRENCY, formatMoney } from '@/plans/currency';
import { adminChange, adminGet } from '../api';
import { actionName, changes, count, dateInput, formatDay, formatDayTime, usd } from '../format';
import { AdminDialog, Loading, PageTitle, Problem, Status, type Tone } from '../ui';

/**
 * Orders (D-190). Orders are paid by bank transfer until a payment gateway
 * exists; an admin finds the payment here and marks the order paid, which
 * starts the plan. Every change goes to the server, which checks the admin,
 * a passkey sign-in from the last 10 minutes, and writes the audit log.
 */

type ListPage = {
  readonly orders: OrderListRow[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly counts: Readonly<Record<OrderStatus, number>>;
};

const TONES: Readonly<Record<OrderStatus, string | undefined>> = {
  'awaiting-payment': 'warn',
  paid: 'pro',
  expired: undefined,
  cancelled: undefined,
  refunded: 'bad',
};

function StatusTag({ status }: { readonly status: OrderStatus }): React.JSX.Element {
  return <span className="adm-tag" data-tone={TONES[status]} data-order-status={status}>{STATUS_NAMES[status]}</span>;
}

/** The buyer's currency, as fixed on the order; null for US dollars. */
function local(order: Pick<OrderRecord, 'currency' | 'currencyAmount'>): string | null {
  return order.currency === BASE_CURRENCY ? null : formatMoney(order.currencyAmount, order.currency);
}

function what(order: OrderRecord): string {
  return `${planLabel(order.plan, order.seats, order.quoteId !== null)}, ${order.billing}`;
}

export function OrdersSection({ orderId }: { readonly orderId: string | null }): React.JSX.Element {
  return orderId === null ? <OrderList /> : <OrderDetail key={orderId} orderId={orderId} />;
}

function OrderList(): React.JSX.Element {
  const searchId = useId();
  const [status, setStatus] = useState<OrderStatus | null>('awaiting-payment');
  const [query, setQuery] = useState('');
  const [asked, setAsked] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListPage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ q: asked, page: String(page) });
    if (status !== null) params.set('status', status);
    const result = await adminGet<ListPage>(`/orders?${params.toString()}`);
    if (result.ok) { setData(result.data); setProblem(null); } else setProblem(result.message);
  }, [asked, page, status]);
  useEffect(() => { void load(); }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filters: readonly { value: OrderStatus | null; label: string }[] = [
    ...ORDER_STATUSES.map((s) => ({ value: s, label: STATUS_NAMES[s] })),
    { value: null, label: 'All' },
  ];

  return (
    <div data-orders-list>
      <PageTitle lede="Orders are paid by bank transfer. When a payment arrives, open its order and mark it paid: that starts the plan and emails the buyer.">Orders</PageTitle>
      <div className="ui-seg adm-seg mb-3" role="group" aria-label="Which orders">
        {filters.map((f) => (
          <button
            key={f.label}
            type="button"
            aria-pressed={status === f.value}
            className="ui-seg-opt"
            data-order-filter={f.value ?? 'all'}
            onClick={() => { setStatus(f.value); setPage(1); }}
          >{f.label}{f.value !== null && data !== null ? ` (${count(data.counts[f.value])})` : ''}</button>
        ))}
      </div>
      <form
        role="search"
        className="adm-row mb-4"
        onSubmit={(event) => { event.preventDefault(); setPage(1); setAsked(query.trim()); }}
      >
        <label className="adm-field grow" htmlFor={searchId} style={{ minWidth: 220 }}>
          <span>Reference, name, email or organisation</span>
          <input id={searchId} type="search" className="ui-field" value={query} onChange={(e) => { setQuery(e.target.value); }} autoComplete="off" data-order-search />
        </label>
        <button type="submit" className="ui-btn ui-btn--primary">Search orders</button>
      </form>
      {problem !== null && <Problem text={problem} />}
      {data === null && problem === null && <Loading />}
      {data !== null && (
        <>
          <p className="adm-note" role="status" data-order-count>
            {data.total === 0 ? 'No orders here.' : `${count(data.total)} ${data.total === 1 ? 'order' : 'orders'}.`}
          </p>
          {data.orders.length > 0 && (
            <div className="adm-table-wrap">
              <table className="adm-table adm-table--cards" data-order-table>
                <caption className="sr-only">Orders, newest first</caption>
                <thead>
                  <tr>
                    <th scope="col">Reference</th>
                    <th scope="col">Buyer</th>
                    <th scope="col">Plan</th>
                    <th scope="col" className="num">US dollars</th>
                    <th scope="col" className="num">Buyer's currency</th>
                    <th scope="col">Status</th>
                    <th scope="col">Placed</th>
                  </tr>
                </thead>
                <tbody>
                  {data.orders.map((o) => (
                    <tr key={o.id} data-order-row={o.reference}>
                      <td data-label="Reference"><a href={`#orders/${encodeURIComponent(o.id)}`} className="adm-mono">{o.reference}</a></td>
                      <td data-label="Buyer">
                        {o.buyerName}
                        <div className="text-ink-muted">{o.buyerEmail}</div>
                        {o.organisation !== null && <div className="text-ink-muted">{o.organisation}</div>}
                      </td>
                      <td data-label="Plan">{what(o)}</td>
                      <td data-label="US dollars" className="num">{usd(o.usdCents)}</td>
                      <td data-label="Buyer's currency" className="num">{local(o) ?? 'US dollars'}</td>
                      <td data-label="Status"><StatusTag status={o.status} /></td>
                      <td data-label="Placed">{formatDayTime(o.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {pages > 1 && (
            <nav className="adm-pager" aria-label="Pages of orders">
              <button type="button" className="ui-btn ui-btn--secondary" disabled={page <= 1} onClick={() => { setPage((p) => p - 1); }}>Previous</button>
              <span>Page {page} of {pages}</span>
              <button type="button" className="ui-btn ui-btn--secondary" disabled={page >= pages} onClick={() => { setPage((p) => p + 1); }}>Next</button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}

type Detail = {
  readonly order: OrderRecord;
  readonly account: UserRow | null;
  readonly team: Team | null;
  readonly membership: { readonly ownerId: string; readonly ownerEmail: string } | null;
  readonly history: AuditRecord[];
  readonly paymentDetailsReady: boolean;
  readonly paymentCurrency: string;
};

type Open = 'paid' | 'cancel' | 'refund' | null;

function OrderDetail({ orderId }: { readonly orderId: string }): React.JSX.Element {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; tone: Tone } | null>(null);
  const [open, setOpen] = useState<Open>(null);

  const load = useCallback(async () => {
    const result = await adminGet<Detail>(`/orders/${encodeURIComponent(orderId)}`);
    if (result.ok) { setDetail(result.data); setProblem(null); } else setProblem(result.status === 404 ? 'There is no order with that id.' : result.message);
  }, [orderId]);
  useEffect(() => { void load(); }, [load]);

  /** Sends a change; the message when the server refuses it, or null when done. */
  const run = async (path: string, body: unknown, whatFor: string, done: string): Promise<string | null> => {
    setSaid(null);
    const result = await adminChange(`/orders/${encodeURIComponent(orderId)}${path}`, body, whatFor);
    if (!result.ok) return result.message;
    setOpen(null);
    setSaid({ text: done, tone: 'good' });
    await load();
    return null;
  };

  if (detail === null) {
    return (
      <>
        <a href="#orders" className="adm-back">← All orders</a>
        {problem !== null ? <><PageTitle>Order</PageTitle><Problem text={problem} /></> : <Loading />}
      </>
    );
  }

  const o = detail.order;
  const l = local(o);
  const per = o.billing === 'yearly' ? 'a year' : 'a month';
  return (
    <div data-order-detail={o.reference}>
      <a href="#orders" className="adm-back">← All orders</a>
      <PageTitle lede={<>{what(o)}. <StatusTag status={o.status} /></>}><span className="adm-mono">{o.reference}</span></PageTitle>
      <Status text={said?.text ?? null} tone={said?.tone} testId="order" />

      <div className="adm-grid mt-2">
        <section className="adm-panel" aria-labelledby="adm-order-facts">
          <h2 id="adm-order-facts" className="adm-h2">The order</h2>
          <dl className="adm-dl mt-3">
            <dt>Plan</dt><dd>{what(o)}{o.quoteId !== null && ' (from a saved quote)'}</dd>
            <dt>Storage</dt><dd>{formatStorage(o.storageGb)}{o.extraStorageBlocks > 0 && `, of which ${formatStorage(o.extraStorageBlocks * 100)} extra`}</dd>
            <dt>Price</dt><dd data-fact="usd">{usd(o.usdCents)} {per}</dd>
            <dt>Buyer's currency</dt><dd data-fact="local">{l === null ? 'US dollars' : `${l} at ${String(o.rate)} to the dollar`}</dd>
            <dt>Placed</dt><dd>{formatDayTime(o.createdAt)}</dd>
            <dt>Status</dt><dd><StatusTag status={o.status} /></dd>
            {o.reminderSentAt !== null && <><dt>Reminder sent</dt><dd>{formatDayTime(o.reminderSentAt)}</dd></>}
            {o.paidAt !== null && <><dt>Paid on</dt><dd data-fact="paid-on">{formatDay(o.paidAt)}, reference {o.paymentReference}</dd></>}
            {o.periodEndsAt !== null && <><dt>Plan runs</dt><dd data-fact="period">{formatDay(o.periodStartsAt)} to {formatDay(o.periodEndsAt)}</dd></>}
            {o.cancelledAt !== null && <><dt>Cancelled</dt><dd>{formatDayTime(o.cancelledAt)}{o.cancelReason !== null && `: ${o.cancelReason}`}</dd></>}
            {o.refundedAt !== null && <><dt>Refunded</dt><dd>{usd(o.refundUsdCents ?? 0)} on {formatDay(o.refundedAt)}: {o.refundReason}</dd></>}
          </dl>
          {o.status === 'awaiting-payment' && !detail.paymentDetailsReady && (
            <p className="adm-warning mt-3" role="note">
              The bank details for {detail.paymentCurrency} are not set, so the buyer was told they follow by email within one working day. Send them by hand.
            </p>
          )}
        </section>

        <section className="adm-panel" aria-labelledby="adm-order-buyer">
          <h2 id="adm-order-buyer" className="adm-h2">The buyer</h2>
          <dl className="adm-dl mt-3">
            <dt>Name</dt><dd>{o.buyerName}</dd>
            <dt>Email</dt><dd>{o.buyerEmail}</dd>
            <dt>Account</dt><dd>{detail.account === null ? 'Deleted' : <a href={`#users/${encodeURIComponent(detail.account.id)}`}>{detail.account.email}</a>}</dd>
            <dt>Organisation</dt><dd>{o.organisation ?? 'None given'}</dd>
            <dt>Country</dt><dd>{countryName(o.country)}</dd>
            <dt>Note</dt><dd className="adm-pre">{o.note ?? 'None'}</dd>
            <dt>Agreed</dt><dd>Terms, refund policy and starting straight away, {formatDayTime(o.consentTermsAt)} (wording of {o.consentVersion})</dd>
            <dt>Product news</dt><dd>{o.consentNews ? `Yes, ${formatDayTime(o.consentNewsAt)}` : 'No'}</dd>
          </dl>
        </section>

        <section className="adm-panel" aria-labelledby="adm-order-actions">
          <h2 id="adm-order-actions" className="adm-h2">Actions</h2>
          <p className="adm-note">Each one asks for your passkey if you signed in more than 10 minutes ago, is written to the audit log and emails the buyer.</p>
          <div className="adm-actions">
            {(o.status === 'awaiting-payment' || o.status === 'expired') && (
              <>
                <button type="button" className="ui-btn ui-btn--primary" data-action="mark-paid" onClick={() => { setOpen('paid'); }}>Mark as paid…</button>
                <button type="button" className="ui-btn ui-btn--secondary" data-action="cancel" onClick={() => { setOpen('cancel'); }}>Cancel order…</button>
              </>
            )}
            {o.status === 'paid' && <button type="button" className="ui-btn ui-btn--danger" data-action="refund" onClick={() => { setOpen('refund'); }}>Refund…</button>}
          </div>
          {(o.status === 'cancelled' || o.status === 'refunded') && <p className="adm-note mt-2 mb-0">Nothing more can be done to this order.</p>}
        </section>

        {detail.team !== null && (
          <section className="adm-panel" aria-labelledby="adm-order-team">
            <h2 id="adm-order-team" className="adm-h2">The team</h2>
            <TeamFacts team={detail.team} />
          </section>
        )}
      </div>

      <section className="mt-2" aria-labelledby="adm-order-history">
        <h2 id="adm-order-history" className="adm-h2 mb-2">History</h2>
        {detail.history.length === 0
          ? <p className="adm-note">Nothing yet.</p>
          : (
            <ul className="adm-history" data-order-history>
              {detail.history.map((h) => (
                <li key={h.id}>
                  <span className="text-ink-muted">{formatDayTime(h.at)}</span>{' '}
                  <strong>{actionName(h.action)}</strong>
                  {h.actorEmail !== null && <> by {h.actorEmail}</>}
                  {changes(h.before, h.after).filter((c) => c.before !== c.after).length > 0 && (
                    <span className="text-ink-muted">: {changes(h.before, h.after).filter((c) => c.before !== c.after).map((c) => `${c.key} ${c.before || 'none'} → ${c.after || 'none'}`).join('; ')}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
      </section>

      {open === 'paid' && <MarkPaidDialog order={o} onClose={() => { setOpen(null); }} onSend={(body) => run('/mark-paid', body, 'mark this order as paid', 'Marked as paid. The plan is active and the buyer has been emailed.')} />}
      {open === 'cancel' && <CancelDialog order={o} onClose={() => { setOpen(null); }} onSend={(body) => run('/cancel', body, 'cancel this order', 'Cancelled. The buyer has been emailed.')} />}
      {open === 'refund' && <RefundDialog order={o} onClose={() => { setOpen(null); }} onSend={(body) => run('/refund', body, 'refund this order', 'Refunded. The account is on Free and the buyer has been emailed.')} />}
    </div>
  );
}

/** A team's seats and members (D-190), here and in the Users section. */
export function TeamFacts({ team }: { readonly team: Team }): React.JSX.Element {
  return (
    <div data-admin-team>
      <p className="adm-note">{team.used} of {team.seats} seats used{team.active ? '' : '. The team plan is not active'}.</p>
      <ul className="adm-history">
        <li><strong>{team.ownerEmail}</strong> <span className="text-ink-muted">owner</span></li>
        {team.members.map((m) => (
          <li key={m.userId} data-admin-team-member={m.email} data-admin-team-role={m.role}>
            <a href={`#users/${encodeURIComponent(m.userId)}`}>{m.email}</a>{' '}
            <span className="text-ink-muted">{ROLE_LABELS[m.role].toLowerCase()}, since {formatDay(m.joinedAt)}{m.locked ? ', kept on by the domain lock' : ''}</span>
          </li>
        ))}
        {team.invites.map((i) => (
          <li key={i.id}>{i.email} <span className="text-ink-muted">invited as {ROLE_LABELS[i.role].toLowerCase()}, until {formatDay(i.expiresAt)}</span></li>
        ))}
      </ul>
      {/* The company domain (D-201), read-only here: the owner sets it up on /team. */}
      <p className="adm-note" data-admin-team-domain>
        {team.domain === null
          ? 'No company domain claimed.'
          : `Company domain: ${team.domain.domain}, ${team.domain.verifiedAt === null ? 'not verified yet' : `verified on ${formatDay(team.domain.verifiedAt)}`}. `
            + `Members on it ${team.domain.verifiedAt !== null && team.domain.lockMembers ? 'are kept on the team (locked)' : 'can leave (not locked)'}.`}
      </p>
    </div>
  );
}

type Send = (body: Record<string, unknown>) => Promise<string | null>;

/** A field with its label, and its error linked to it. */
function Field({ id, label, error, hint, children }: { readonly id: string; readonly label: string; readonly error: string | null; readonly hint?: string; readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="adm-field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint !== undefined && <small id={`${id}-hint`}>{hint}</small>}
      {error !== null && <p id={`${id}-error`} className="adm-error" data-field-error>{error}</p>}
    </div>
  );
}

function described(id: string, error: string | null, hint = false): string | undefined {
  return [hint ? `${id}-hint` : '', error !== null ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;
}

function MarkPaidDialog({ order, onClose, onSend }: { readonly order: OrderRecord; readonly onClose: () => void; readonly onSend: Send }): React.JSX.Element {
  const id = useId();
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(dateInput(Date.now()));
  const [errors, setErrors] = useState<{ reference: string | null; paidOn: string | null }>({ reference: null, paidOn: null });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const l = local(order);
  return (
    <AdminDialog
      title="Mark as paid"
      description={<>Check that {usd(order.usdCents)}{l === null ? '' : ` (or ${l})`} has arrived with the reference {order.reference}. This starts the {planLabel(order.plan, order.seats, order.quoteId !== null)} plan for one {order.billing === 'yearly' ? 'year' : 'month'} from the date of payment, and emails the buyer.</>}
      onClose={onClose}
      testId="mark-paid"
    >
      <form
        className="adm-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const next = {
            reference: reference.trim() === '' ? 'Enter the payment reference from the bank statement.' : null,
            paidOn: paidOn === '' ? 'Enter the date the payment arrived.' : paidOn > dateInput(Date.now()) ? 'The date cannot be in the future.' : null,
          };
          setErrors(next);
          if (next.reference !== null || next.paidOn !== null) return;
          setBusy(true);
          setProblem(null);
          void onSend({ paymentReference: reference.trim(), paidOn }).then(setProblem).finally(() => { setBusy(false); });
        }}
      >
        <Field id={`${id}-ref`} label="Payment reference" error={errors.reference} hint="As it appears on the bank statement.">
          <input id={`${id}-ref`} className="ui-field" value={reference} maxLength={120} autoComplete="off" onChange={(e) => { setReference(e.target.value); }}
            aria-invalid={errors.reference !== null || undefined} aria-describedby={described(`${id}-ref`, errors.reference, true)} data-paid-reference />
        </Field>
        <Field id={`${id}-date`} label="Date of payment" error={errors.paidOn}>
          <input id={`${id}-date`} className="ui-field" type="date" value={paidOn} max={dateInput(Date.now())} onChange={(e) => { setPaidOn(e.target.value); }}
            aria-invalid={errors.paidOn !== null || undefined} aria-describedby={described(`${id}-date`, errors.paidOn)} style={{ maxWidth: 200 }} data-paid-on />
        </Field>
        {problem !== null && <Problem text={problem} />}
        <div className="adm-actions justify-end">
          <button type="button" className="ui-btn ui-btn--secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="ui-btn ui-btn--primary" disabled={busy} data-confirm-paid>Mark as paid</button>
        </div>
      </form>
    </AdminDialog>
  );
}

function CancelDialog({ order, onClose, onSend }: { readonly order: OrderRecord; readonly onClose: () => void; readonly onSend: Send }): React.JSX.Element {
  const id = useId();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <AdminDialog title="Cancel this order?" description={<>Order {order.reference} will be closed and the buyer emailed. Nothing was charged, so nothing is refunded.</>} onClose={onClose} testId="cancel">
      <form className="adm-form" noValidate onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setProblem(null);
        void onSend({ reason: reason.trim() }).then(setProblem).finally(() => { setBusy(false); });
      }}>
        <Field id={`${id}-reason`} label="Reason (optional, shown to the buyer)" error={null}>
          <textarea id={`${id}-reason`} className="ui-field" maxLength={500} value={reason} onChange={(e) => { setReason(e.target.value); }} />
        </Field>
        {problem !== null && <Problem text={problem} />}
        <div className="adm-actions justify-end">
          <button type="button" className="ui-btn ui-btn--secondary" onClick={onClose}>Keep the order</button>
          <button type="submit" className="ui-btn ui-btn--danger" disabled={busy} data-confirm-cancel>Cancel order</button>
        </div>
      </form>
    </AdminDialog>
  );
}

function RefundDialog({ order, onClose, onSend }: { readonly order: OrderRecord; readonly onClose: () => void; readonly onSend: Send }): React.JSX.Element {
  const id = useId();
  const [amount, setAmount] = useState((order.usdCents / 100).toFixed(2));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ amount: string | null; reason: string | null }>({ amount: null, reason: null });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <AdminDialog
      title="Refund this order?"
      description={<>Record the refund you have sent for {order.reference}. The account goes back to Free{order.plan === 'team' ? ', with everyone on its team' : ''}, and the buyer is emailed.</>}
      onClose={onClose}
      testId="refund"
    >
      <form className="adm-form" noValidate onSubmit={(event) => {
        event.preventDefault();
        const cents = Math.round(Number(amount) * 100);
        const next = {
          amount: !/^\d+(\.\d{1,2})?$/.test(amount.trim()) || cents < 1 || cents > order.usdCents ? `Enter an amount from $0.01 to ${usd(order.usdCents)}.` : null,
          reason: reason.trim() === '' ? 'Give a reason.' : null,
        };
        setErrors(next);
        if (next.amount !== null || next.reason !== null) return;
        setBusy(true);
        setProblem(null);
        void onSend({ amountCents: cents, reason: reason.trim() }).then(setProblem).finally(() => { setBusy(false); });
      }}>
        <Field id={`${id}-amount`} label="Amount refunded, in US dollars" error={errors.amount} hint={`Up to ${usd(order.usdCents)}.`}>
          <input id={`${id}-amount`} className="ui-field" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); }}
            aria-invalid={errors.amount !== null || undefined} aria-describedby={described(`${id}-amount`, errors.amount, true)} style={{ maxWidth: 160 }} data-refund-amount />
        </Field>
        <Field id={`${id}-reason`} label="Reason" error={errors.reason}>
          <textarea id={`${id}-reason`} className="ui-field" maxLength={500} value={reason} onChange={(e) => { setReason(e.target.value); }}
            aria-invalid={errors.reason !== null || undefined} aria-describedby={described(`${id}-reason`, errors.reason)} data-refund-reason />
        </Field>
        {problem !== null && <Problem text={problem} />}
        <div className="adm-actions justify-end">
          <button type="button" className="ui-btn ui-btn--secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="ui-btn ui-btn--danger" disabled={busy} data-confirm-refund>Refund</button>
        </div>
      </form>
    </AdminDialog>
  );
}
