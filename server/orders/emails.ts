import { BASE_CURRENCY, currencyInfo, formatMoney } from '../../src/plans/currency';
import { formatStorage } from '../../src/plans/catalogue';
import { STATUS_NAMES, countryName, daysWord, planLabel, ORDER_VALID_DAYS } from '../../src/orders/order';
import type { Email } from '../plans/emails';
import { detailLines, type PaymentInstructions } from './payment';
import type { OrderRecord } from './db';
import { BRAND } from '../../src/brand';

/**
 * The emails orders and teams send (D-190), in plain British English, each
 * with a plain text part and a simple HTML part: no images and no tracking.
 * Anything the buyer typed is escaped before it goes into the HTML.
 */

export const PRODUCT = BRAND.name;

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const timeFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short' });

export function day(ms: number): string {
  return dayFormat.format(ms);
}

function dayTime(ms: number): string {
  return timeFormat.format(ms);
}

/** "$30.00", from US cents. */
export function usd(cents: number): string {
  return formatMoney(cents / 100, BASE_CURRENCY);
}

/** The amount in the buyer's currency, as it was fixed on the order, or null in US dollars. */
export function localAmount(order: Pick<OrderRecord, 'currency' | 'currencyAmount'>): string | null {
  return order.currency === BASE_CURRENCY ? null : formatMoney(order.currencyAmount, order.currency);
}

export function orderWhat(order: Pick<OrderRecord, 'plan' | 'seats' | 'quoteId' | 'billing' | 'storageGb' | 'extraStorageBlocks'>): string {
  const extra = order.extraStorageBlocks > 0 ? `, with ${formatStorage(order.extraStorageBlocks * 100)} extra storage` : '';
  return `${planLabel(order.plan, order.seats, order.quoteId !== null)}, billed ${order.billing === 'yearly' ? 'yearly' : 'monthly'}${extra} (${formatStorage(order.storageGb)} in all)`;
}

function period(order: Pick<OrderRecord, 'billing'>): string {
  return order.billing === 'yearly' ? 'a year' : 'a month';
}

/** One paragraph of plain text, or several lines kept together. */
type Block = string | { readonly lines: readonly { readonly label: string; readonly value: string }[] } | { readonly link: string; readonly label: string };

function render(subject: string, blocks: readonly Block[]): Email {
  const text = blocks.map((b) => {
    if (typeof b === 'string') return b;
    if ('lines' in b) return b.lines.map((l) => `${l.label}: ${l.value}`).join('\n');
    return `${b.label}: ${b.link}`;
  }).join('\n\n');
  const html = [
    `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(subject)}</title></head>`,
    '<body style="margin:0;padding:24px;background:#f7f2ea;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#2a2420;">',
    '<div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e6ddd0;border-radius:16px;padding:28px;">',
    ...blocks.map((b) => {
      if (typeof b === 'string') return `<p style="margin:0 0 14px;font-size:15px;line-height:1.5;">${escape(b)}</p>`;
      if ('lines' in b) {
        return `<table role="presentation" style="margin:0 0 16px;border-collapse:collapse;font-size:15px;line-height:1.5;">${b.lines.map((l) =>
          `<tr><td style="padding:2px 16px 2px 0;color:#6b6058;vertical-align:top;">${escape(l.label)}</td><td style="padding:2px 0;font-weight:600;">${escape(l.value)}</td></tr>`).join('')}</table>`;
      }
      return `<p style="margin:0 0 14px;font-size:15px;line-height:1.5;"><a href="${escape(b.link)}" style="color:#9a3412;">${escape(b.label)}</a></p>`;
    }),
    '</div>',
    `<p style="max-width:520px;margin:16px auto 0;font-size:12px;color:#6b6058;text-align:center;">${PRODUCT}</p>`,
    '</body></html>',
  ].join('');
  return { subject, text: `${text}\n`, html };
}

function base(appUrl: string): string {
  return appUrl.replace(/\/+$/, '');
}

export function orderPageUrl(appUrl: string, reference: string): string {
  return `${base(appUrl)}/order?ref=${encodeURIComponent(reference)}`;
}

export function consoleOrderUrl(appUrl: string, id: string): string {
  return `${base(appUrl)}/admin#orders/${encodeURIComponent(id)}`;
}

function amountLines(order: OrderRecord): { label: string; value: string }[] {
  const local = localAmount(order);
  const lines = [
    { label: 'Reference', value: order.reference },
    { label: 'Plan', value: orderWhat(order) },
    { label: 'Price', value: `${usd(order.usdCents)} ${period(order)} (US dollars, the binding price)` },
  ];
  if (local !== null) lines.push({ label: `In ${currencyInfo(order.currency)?.name ?? order.currency}`, value: `${local}, at the rate fixed when you ordered` });
  return lines;
}

/** How to pay: the account, or that the details follow. Never a placeholder. */
function howToPay(order: OrderRecord, pay: PaymentInstructions): Block[] {
  if (!pay.ready) {
    return [
      pay.message,
      `When you pay, write ${order.reference} as the payment reference so we can match it to your order.`,
    ];
  }
  const amount = pay.currency === order.currency ? formatMoney(order.currencyAmount, order.currency) : usd(order.usdCents);
  const blocks: Block[] = [
    `Please pay ${amount} by bank transfer to this account, with ${order.reference} as the payment reference:`,
    { lines: [...detailLines(pay.details), { label: 'Reference', value: order.reference }] },
  ];
  if (pay.currency !== BASE_CURRENCY && pay.currency === order.currency) {
    blocks.push(`The amount in ${currencyInfo(pay.currency)?.name ?? pay.currency} holds until ${dayTime(order.createdAt + 24 * 60 * 60 * 1000)}. After that we use the rate on the day your payment arrives; the US dollar price does not change.`);
  }
  return blocks;
}

/* ── To the buyer ───────────────────────────────────────────────────────── */

export function orderPlacedEmail(order: OrderRecord, pay: PaymentInstructions, appUrl: string): Email {
  return render(`Your order ${order.reference}: how to pay`, [
    `Hello ${order.buyerName},`,
    `Thank you for your order. It is saved and waiting for your payment. Nothing has been charged.`,
    { lines: amountLines(order) },
    ...howToPay(order, pay),
    `The order stays open for ${daysWord(ORDER_VALID_DAYS)}, until ${day(order.createdAt + ORDER_VALID_DAYS * 24 * 60 * 60 * 1000)}. We start your plan as soon as your payment arrives, and email you when it is active.`,
    { label: 'See your order', link: orderPageUrl(appUrl, order.reference) },
    'If you did not place this order, reply to this email and we will cancel it.',
  ]);
}

export function orderReminderEmail(order: OrderRecord, pay: PaymentInstructions, appUrl: string, payableUntil: number): Email {
  return render(`Reminder: your order ${order.reference} is waiting for payment`, [
    `Hello ${order.buyerName},`,
    `Your order ${order.reference} is still waiting for payment. It closes on ${day(payableUntil)}. If you have already paid, thank you: there is nothing more to do, and we will email you when your plan is active.`,
    { lines: amountLines(order) },
    ...howToPay(order, pay),
    { label: 'See your order', link: orderPageUrl(appUrl, order.reference) },
  ]);
}

export function orderExpiredEmail(order: OrderRecord, appUrl: string): Email {
  return render(`Your order ${order.reference} has closed`, [
    `Hello ${order.buyerName},`,
    `We did not receive a payment for order ${order.reference} within ${daysWord(ORDER_VALID_DAYS)}, so it has closed. Nothing was charged and your account is unchanged.`,
    'If you paid recently, reply to this email with the date and we will match it to the order.',
    { label: 'Order again', link: `${base(appUrl)}/pricing` },
  ]);
}

export function orderPaidEmail(order: OrderRecord, appUrl: string): Email {
  return render(`Payment received: your ${planLabel(order.plan, order.seats, order.quoteId !== null)} plan is active`, [
    `Hello ${order.buyerName},`,
    `We have received your payment for order ${order.reference}. Your plan is active now.`,
    { lines: [
      { label: 'Plan', value: orderWhat(order) },
      { label: 'Paid', value: `${usd(order.usdCents)} on ${day(order.paidAt ?? order.updatedAt)}` },
      { label: 'Runs until', value: day(order.periodEndsAt ?? order.updatedAt) },
    ] },
    order.plan === 'team'
      ? 'You can now invite your team. Each person you invite gets the plan as soon as they accept.'
      : 'Open the studio to use it: the watermark is gone and the Pro limits apply.',
    order.plan === 'team' ? { label: 'Invite your team', link: `${base(appUrl)}/team` } : { label: 'Open the studio', link: `${base(appUrl)}/studio` },
    'We will remind you 7 days and 1 day before it ends.',
  ]);
}

export function orderCancelledEmail(order: OrderRecord, appUrl: string): Email {
  return render(`Your order ${order.reference} has been cancelled`, [
    `Hello ${order.buyerName},`,
    `Your order ${order.reference} has been cancelled. Nothing was charged and your account is unchanged.`,
    order.cancelReason !== null && order.cancelReason !== '' ? `Reason: ${order.cancelReason}` : 'If you did not expect this, reply to this email.',
    { label: 'See plans', link: `${base(appUrl)}/pricing` },
  ]);
}

export function orderRefundedEmail(order: OrderRecord): Email {
  return render(`Your refund for order ${order.reference}`, [
    `Hello ${order.buyerName},`,
    `We have refunded ${usd(order.refundUsdCents ?? 0)} for order ${order.reference}, to the account you paid from. It can take a few working days to arrive.`,
    order.refundReason !== null && order.refundReason !== '' ? `Reason: ${order.refundReason}` : '',
    'Your account is back on the Free plan. Your projects on your devices are not touched.',
  ].filter((b) => b !== ''));
}

export function renewalReminderEmail(order: OrderRecord, days: 7 | 1, appUrl: string): Email {
  const ends = order.periodEndsAt ?? order.updatedAt;
  const params = new URLSearchParams({ plan: order.plan, billing: order.billing, currency: order.currency });
  if (order.plan === 'team' && order.seats !== null && order.quoteId === null) params.set('seats', String(order.seats));
  if (order.quoteId !== null) params.set('quote', order.quoteId);
  return render(days === 1 ? 'Your plan ends tomorrow' : 'Your plan ends in 7 days', [
    `Hello ${order.buyerName},`,
    `Your ${planLabel(order.plan, order.seats, order.quoteId !== null)} plan ends on ${day(ends)} (${days === 1 ? 'tomorrow' : 'in 7 days'}).`,
    'To keep it, place a renewal order and pay by bank transfer as before. Paying early loses nothing: the new period starts when the current one ends.',
    { label: 'Renew your plan', link: `${base(appUrl)}/order?${params.toString()}` },
    'If you do not renew, your account goes back to Free when the plan ends. Your projects on your devices are not touched.',
  ]);
}

export function planEndedEmail(order: OrderRecord, readOnlyUntil: number | null, appUrl: string): Email {
  return render('Your plan has ended', [
    `Hello ${order.buyerName},`,
    `Your ${planLabel(order.plan, order.seats, order.quoteId !== null)} plan ended on ${day(order.periodEndsAt ?? order.updatedAt)}, and your account is on the Free plan now.`,
    readOnlyUntil === null
      ? 'Your projects on your devices are not touched.'
      : `You have more than the Free plan's storage online. Those files stay readable until ${day(readOnlyUntil)}; after that the online copies above the Free allowance are deleted. Your projects on your devices are not touched.`,
    { label: 'Order again', link: `${base(appUrl)}/pricing` },
  ]);
}

export function paidLapseFilesEmail(input: { readonly deleteAt: number; readonly days: 7 | 1; readonly appUrl: string }): Email {
  const when = input.days === 1 ? 'tomorrow' : 'in 7 days';
  return render(`Your online files over the Free allowance are deleted ${when}`, [
    'Your paid plan has ended and you have more than the Free plan\'s storage online. Those files have stayed readable for 30 days.',
    `On ${day(input.deleteAt)} (${when}), the online copies above the Free allowance will be deleted. Your most recent files, up to the allowance, stay.`,
    'Projects on your own devices are not touched.',
    { label: 'Order again to keep everything', link: `${base(input.appUrl)}/pricing` },
  ]);
}

/* ── To the admins ──────────────────────────────────────────────────────── */

export function adminNewOrderEmail(order: OrderRecord, accountEmail: string, appUrl: string): Email {
  const local = localAmount(order);
  return render(`New order ${order.reference}: ${planLabel(order.plan, order.seats, order.quoteId !== null)}, ${usd(order.usdCents)}`, [
    `A new order is waiting for payment.`,
    { lines: [
      { label: 'Reference', value: order.reference },
      { label: 'Status', value: STATUS_NAMES[order.status] },
      { label: 'Plan', value: orderWhat(order) },
      { label: 'Price', value: `${usd(order.usdCents)} ${period(order)}${local === null ? '' : ` (${local} at ${String(order.rate)})`}` },
      { label: 'Buyer', value: order.buyerName },
      { label: 'Email', value: order.buyerEmail },
      { label: 'Account', value: accountEmail },
      { label: 'Organisation', value: order.organisation ?? 'None given' },
      { label: 'Country', value: countryName(order.country) },
      { label: 'Product news', value: order.consentNews ? 'Yes' : 'No' },
    ] },
    order.note !== null && order.note !== '' ? `Note: ${order.note}` : 'No note.',
    { label: 'Open it in the console', link: consoleOrderUrl(appUrl, order.id) },
  ]);
}

/* ── Teams ──────────────────────────────────────────────────────────────── */

/** What a returning plan is called in an email: "the Free plan", "your own Pro plan, until 3 January 2027". */
function returnWords(back: { readonly plan: 'free' | 'pro' | 'team'; readonly endsAt: number | null }): string {
  if (back.plan === 'free') return 'the Free plan';
  return `your own ${back.plan === 'pro' ? 'Pro' : 'Team'} plan again${back.endsAt === null ? '' : `, until ${day(back.endsAt)}`}`;
}

export function teamInviteEmail(input: {
  readonly ownerName: string;
  readonly ownerEmail: string;
  readonly link: string;
  readonly expiresAt: number;
  /** "Editor", say (D-201). */
  readonly roleLabel?: string;
  /** Who sent it, when an admin did rather than the owner. */
  readonly inviterName?: string;
  readonly inviterEmail?: string;
}): Email {
  const owner = input.ownerName === '' ? input.ownerEmail : `${input.ownerName} (${input.ownerEmail})`;
  const byAdmin = input.inviterEmail !== undefined && input.inviterEmail.toLowerCase() !== input.ownerEmail.toLowerCase();
  const inviter = byAdmin ? (input.inviterName === undefined || input.inviterName === '' ? input.inviterEmail ?? '' : `${input.inviterName} (${input.inviterEmail ?? ''})`) : owner;
  const team = byAdmin ? `${owner}'s team` : 'their team';
  return render(`You are invited to a team on ${PRODUCT}`, [
    'Hello,',
    `${inviter} has invited you to ${team} on ${PRODUCT}${input.roleLabel === undefined ? '' : `, as ${/^[AEIOU]/.test(input.roleLabel) ? 'an' : 'a'} ${input.roleLabel.toLowerCase()}`}. Joining gives you the team's plan: no watermark, Pro designs, longer videos and pictures up to 4K. The team owner pays; it costs you nothing.`,
    { label: 'Accept the invitation', link: input.link },
    `The invitation works until ${day(input.expiresAt)}. Sign in with this email address to accept it, or create an account with it if you do not have one yet.`,
    'If you were not expecting this, you can ignore this email.',
  ]);
}

export function teamRemovedEmail(input: { readonly ownerName: string; readonly ownerEmail: string; readonly returnsTo?: { readonly plan: 'free' | 'pro' | 'team'; readonly endsAt: number | null } }): Email {
  const who = input.ownerName === '' ? input.ownerEmail : input.ownerName;
  return render(`You have left a team on ${PRODUCT}`, [
    'Hello,',
    `You have been removed from ${who}'s team on ${PRODUCT}. Your account is on ${returnWords(input.returnsTo ?? { plan: 'free', endsAt: null })} now. Your projects on your devices are not touched.`,
  ]);
}

/** To the owner (D-201): a member left the team on their own. */
export function teamLeftEmail(input: { readonly memberName: string; readonly memberEmail: string; readonly appUrl: string }): Email {
  const who = input.memberName === '' ? input.memberEmail : `${input.memberName} (${input.memberEmail})`;
  return render(`Someone has left your team on ${PRODUCT}`, [
    'Hello,',
    `${who} has left your team on ${PRODUCT}. Their seat is free again, for someone else to use.`,
    { label: 'See your team', link: `${base(input.appUrl)}/team` },
  ]);
}

/**
 * To someone mentioned in a comment on a team design (D-202): who, on which
 * design, the comment itself, and a link that opens the studio on that
 * design and comment. One a person a comment, at most.
 */
export function designMentionEmail(input: { readonly authorName: string; readonly designName: string; readonly comment: string; readonly link: string }): Email {
  const who = input.authorName === '' ? 'Someone on your team' : input.authorName;
  return render(`${who} mentioned you on “${input.designName}”`, [
    'Hello,',
    `${who} mentioned you in a comment on the team design “${input.designName}” on ${PRODUCT}:`,
    input.comment,
    { label: 'Open the design at this comment', link: input.link },
    'You get one email a comment, and none while an earlier one about this design is unread. Your mentions are also listed in your Inbox.',
  ]);
}

/**
 * About a team message left unread (D-206): who wrote, where, a short preview
 * (never the whole message) and a link to the Inbox. At most one a
 * conversation in the quiet period, and only while it is unread.
 */
export function teamMessageEmail(input: {
  readonly authorName: string; readonly why: 'direct' | 'mention' | 'group'; readonly preview: string; readonly link: string;
  /** The group's name, for a mention in a group (D-211). */
  readonly groupName?: string;
}): Email {
  const who = input.authorName === '' ? 'Someone on your team' : input.authorName;
  const place = input.why === 'group' ? (input.groupName === undefined || input.groupName === '' ? 'a team group' : `the group “${input.groupName}”`) : 'your team chat';
  const subject = input.why === 'direct' ? `${who} sent you a message` : `${who} mentioned you in ${place}`;
  return render(subject, [
    'Hello,',
    input.why === 'direct' ? `${who} sent you a direct message on ${PRODUCT}:` : `${who} mentioned you in ${place} on ${PRODUCT}:`,
    input.preview,
    { label: 'Read it in your Inbox', link: input.link },
    'You get at most one email a conversation every ten minutes, and none while you are reading it. You can turn these emails off in your Inbox.',
  ]);
}
