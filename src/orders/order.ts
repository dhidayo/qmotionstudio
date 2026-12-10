import { DAY_MS } from '../plans/trial';
import { largestTeam, teamBundle, type Billing, type Catalogue } from '../plans/catalogue';
import { CURRENCIES } from '../plans/currency';

/**
 * Orders by hand (D-190): the rules the order form and the Worker share.
 *
 * Until a payment gateway exists, an order is a request to pay by bank
 * transfer. It is saved as "awaiting payment" with a short reference, the
 * buyer pays with that reference, and an admin marks it paid in the console,
 * which starts the plan. Plain values and pure functions only, so the page
 * and the server (server/orders) read one rule.
 */

export const ORDER_STATUSES = ['awaiting-payment', 'paid', 'expired', 'cancelled', 'refunded'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const STATUS_NAMES: Readonly<Record<OrderStatus, string>> = {
  'awaiting-payment': 'Awaiting payment',
  paid: 'Paid',
  expired: 'Expired',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};

export function parseStatus(value: unknown): OrderStatus | null {
  return typeof value === 'string' && (ORDER_STATUSES as readonly string[]).includes(value) ? value as OrderStatus : null;
}

/* ── Consent (the owner's wording, exactly) ──────────────────────────────── */

/** Changes whenever any of the three sentences changes; stored on every order. */
export const CONSENT_VERSION = '2026-12-09';

export const CONSENT_TEXT = {
  terms: 'I agree to the Terms and the Refund policy.',
  startNow: 'I ask you to start my plan straight away and I understand that if I cancel within 14 days I will pay only for the time used.',
  news: 'Send me occasional product news. You can stop at any time.',
} as const;

/* ── Timing ─────────────────────────────────────────────────────────────── */

/** An unpaid order lasts 7 days: a reminder on day 5, and it is marked expired on day 8. */
export const ORDER_VALID_DAYS = 7;
export const ORDER_REMINDER_DAY = 5;
export const ORDER_EXPIRY_DAY = ORDER_VALID_DAYS + 1;
/** Renewal reminders go this many days before a paid plan ends. */
export const RENEWAL_REMINDER_DAYS = [7, 1] as const;
/** A team invitation lasts 7 days. */
export const INVITE_VALID_DAYS = 7;
/** A saved custom quote can be ordered for this long (D-189's calculator). */
export const QUOTE_ORDER_DAYS = 30;

/** Midnight UTC at the start of the day `ms` falls in. */
export function startOfDayUtc(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

/** The order's day, counting the day it was placed as day 1 (UTC calendar days). */
export function orderDay(createdAt: number, now: number): number {
  return Math.floor((now - startOfDayUtc(createdAt)) / DAY_MS) + 1;
}

/** When an unpaid order stops being payable: the end of its 7th day. */
export function orderPayableUntil(createdAt: number): number {
  return startOfDayUtc(createdAt) + ORDER_VALID_DAYS * DAY_MS;
}

/** What the daily job should do to an unpaid order today, or null. */
export function unpaidStep(order: { readonly createdAt: number; readonly reminderSentAt: number | null }, now: number): 'remind' | 'expire' | null {
  const day = orderDay(order.createdAt, now);
  if (day >= ORDER_EXPIRY_DAY) return 'expire';
  if (day >= ORDER_REMINDER_DAY && order.reminderSentAt === null) return 'remind';
  return null;
}

/**
 * One month or one year on from `from`, on the same day of the month (UTC),
 * or the month's last day where it has fewer days (31 January to 28 or 29
 * February).
 */
export function addPeriod(from: number, billing: Billing): number {
  const d = new Date(from);
  const year = d.getUTCFullYear() + (billing === 'yearly' ? 1 : 0);
  const month = d.getUTCMonth() + (billing === 'monthly' ? 1 : 0);
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(d.getUTCDate(), lastDay), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
}

/** The last moment of the UTC day `ms` falls in: plans end at the close of a day, as the console sets them (D-189). */
export function endOfDayUtc(ms: number): number {
  return startOfDayUtc(ms) + DAY_MS - 1000;
}

/**
 * The paid period an order buys: from the date of payment, one month or one
 * year, to the close of that day. When the same plan is still running from
 * an earlier payment (a renewal paid before the end), it starts where that
 * one ends instead, so paying early loses nothing.
 */
export function paidPeriod(input: {
  readonly paidAt: number;
  readonly billing: Billing;
  /** The account's current plan end, when it is the same plan and size and still running. */
  readonly runningUntil: number | null;
}): { readonly startsAt: number; readonly endsAt: number } {
  const startsAt = input.runningUntil !== null && input.runningUntil > input.paidAt ? input.runningUntil : input.paidAt;
  return { startsAt, endsAt: endOfDayUtc(addPeriod(startsAt, input.billing)) };
}

/** Which renewal reminder is due for a plan ending at `endsAt`, or null. One at a time, as the trial's emails. */
export function renewalStep(input: { readonly endsAt: number; readonly sent7At: number | null; readonly sent1At: number | null }, now: number): 7 | 1 | null {
  if (now >= input.endsAt) return null;
  if (now >= input.endsAt - RENEWAL_REMINDER_DAYS[1] * DAY_MS) return input.sent1At === null ? 1 : null;
  if (now >= input.endsAt - RENEWAL_REMINDER_DAYS[0] * DAY_MS) return input.sent7At === null ? 7 : null;
  return null;
}

/* ── State changes ──────────────────────────────────────────────────────── */

export type OrderAction = 'mark-paid' | 'cancel' | 'refund' | 'remind' | 'expire';

/**
 * Which statuses each action may start from. A payment that arrives after
 * the order expired can still be recorded; a paid order is refunded, not
 * cancelled; nothing leaves "cancelled" or "refunded".
 */
const FROM: Readonly<Record<OrderAction, readonly OrderStatus[]>> = {
  'mark-paid': ['awaiting-payment', 'expired'],
  cancel: ['awaiting-payment', 'expired'],
  refund: ['paid'],
  remind: ['awaiting-payment'],
  expire: ['awaiting-payment'],
};

const TO: Readonly<Record<OrderAction, OrderStatus>> = {
  'mark-paid': 'paid',
  cancel: 'cancelled',
  refund: 'refunded',
  remind: 'awaiting-payment',
  expire: 'expired',
};

export function nextStatus(from: OrderStatus, action: OrderAction): OrderStatus | null {
  return FROM[action].includes(from) ? TO[action] : null;
}

/* ── References ─────────────────────────────────────────────────────────── */

/** Letters and digits that cannot be misread for each other: no 0, O, 1, I or L. */
export const REFERENCE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const REFERENCE_PATTERN = /^QMS-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{5}$/;

/** "QMS-7K4P2", from five random bytes. */
export function makeReference(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < 5; i++) out += REFERENCE_ALPHABET.charAt((bytes[i] ?? 0) % REFERENCE_ALPHABET.length);
  return `QMS-${out}`;
}

/** A reference as typed by a person: case and spaces forgiven. */
export function normaliseReference(text: string): string | null {
  const ref = text.trim().toUpperCase().replace(/\s+/g, '');
  return REFERENCE_PATTERN.test(ref) ? ref : null;
}

/* ── Countries ──────────────────────────────────────────────────────────── */

/** ISO 3166-1 alpha-2 codes; names come from the browser's or Node's own list. */
const COUNTRY_CODES = (
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG '
  + 'CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH '
  + 'GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY '
  + 'KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG '
  + 'NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SK SL SM SN '
  + 'SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE '
  + 'YT ZA ZM ZW'
).split(' ');

const COUNTRY_SET = new Set(COUNTRY_CODES);

export function isCountry(code: unknown): code is string {
  return typeof code === 'string' && COUNTRY_SET.has(code);
}

let names: Intl.DisplayNames | null = null;

export function countryName(code: string): string {
  try {
    names ??= new Intl.DisplayNames(['en-GB'], { type: 'region' });
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Every country, by name, for the form's list. */
export function countries(): readonly { readonly code: string; readonly name: string }[] {
  return COUNTRY_CODES.map((code) => ({ code, name: countryName(code) })).sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
}

/* ── The form ───────────────────────────────────────────────────────────── */

export type PlanChoice =
  | { readonly kind: 'pro' }
  | { readonly kind: 'team'; readonly seats: number }
  /** A team of more than 50, priced by the admin's calculator: ordered from a saved quote's link. */
  | { readonly kind: 'quote'; readonly quoteId: string };

export type OrderInput = {
  readonly plan: PlanChoice;
  readonly billing: Billing;
  readonly extraStorageBlocks: number;
  readonly currency: string;
  readonly name: string;
  readonly email: string;
  readonly organisation: string;
  readonly country: string;
  readonly note: string;
  readonly consentTerms: true;
  readonly consentStartNow: true;
  readonly consentNews: boolean;
  /** The US cents the form showed, so a price that changed meanwhile is never charged unseen. */
  readonly shownUsdCents: number;
};

export type OrderField =
  | 'plan' | 'billing' | 'extraStorageBlocks' | 'currency' | 'name' | 'email' | 'organisation' | 'country' | 'note'
  | 'consentTerms' | 'consentStartNow';

export const LIMITS = { name: 120, email: 254, organisation: 160, note: 1000, extraStorageBlocks: 100 } as const;

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** A quote's id, as D-189's calculator saves them (a UUID). */
const QUOTE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Removes control characters a person did not mean to type (keeping line breaks where asked), and outer spaces. */
export function cleanText(value: unknown, keepNewlines = false): string {
  if (typeof value !== 'string') return '';
  let out = '';
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    const control = code < 0x20 || code === 0x7f;
    out += control && !(keepNewlines && ch === '\n') ? ' ' : ch;
  }
  return out.trim();
}

const clean = cleanText;

/**
 * The form, checked field by field: the order, or what is wrong with each
 * field in plain words. The server runs exactly this; the page runs it to
 * say so beside the field before anything is sent.
 */
export function checkOrderInput(body: unknown, catalogue: Catalogue):
  | { readonly ok: true; readonly input: OrderInput }
  | { readonly ok: false; readonly problems: Partial<Record<OrderField, string>> } {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const problems: Partial<Record<OrderField, string>> = {};

  let plan: PlanChoice | null = null;
  const p = b['plan'];
  if (p === 'pro') plan = { kind: 'pro' };
  else if (p === 'team') {
    const seats = b['seats'];
    if (typeof seats === 'number' && teamBundle(seats, catalogue) !== null) plan = { kind: 'team', seats };
    else problems.plan = `Choose a team size. Teams of more than ${String(largestTeam(catalogue))} are priced for you.`;
  } else if (p === 'quote') {
    const id = b['quoteId'];
    if (typeof id === 'string' && QUOTE_ID.test(id)) plan = { kind: 'quote', quoteId: id };
    else problems.plan = 'This quote link is not complete. Use the link we sent you.';
  } else problems.plan = 'Choose a plan.';

  const billing = b['billing'];
  if (billing !== 'monthly' && billing !== 'yearly') problems.billing = 'Choose monthly or yearly.';

  const blocks = b['extraStorageBlocks'] ?? 0;
  if (typeof blocks !== 'number' || !Number.isInteger(blocks) || blocks < 0 || blocks > LIMITS.extraStorageBlocks) {
    problems.extraStorageBlocks = `Choose from 0 to ${String(LIMITS.extraStorageBlocks)} blocks of extra storage.`;
  }

  const currency = typeof b['currency'] === 'string' ? b['currency'].toUpperCase() : '';
  if (!CURRENCIES.some((c) => c.code === currency)) problems.currency = 'Choose a currency from the list.';

  const name = clean(b['name']);
  if (name === '') problems.name = 'Enter your name.';
  else if (name.length > LIMITS.name) problems.name = `Use up to ${String(LIMITS.name)} characters.`;

  const email = clean(b['email']).toLowerCase();
  if (email === '') problems.email = 'Enter your email address.';
  else if (email.length > LIMITS.email || !EMAIL.test(email)) problems.email = 'Enter an email address like name@example.com.';

  const organisation = clean(b['organisation']);
  if (organisation.length > LIMITS.organisation) problems.organisation = `Use up to ${String(LIMITS.organisation)} characters.`;

  const country = b['country'];
  if (!isCountry(country)) problems.country = 'Choose your country.';

  const note = clean(b['note'], true);
  if (note.length > LIMITS.note) problems.note = `Use up to ${String(LIMITS.note)} characters.`;

  // The two required boxes must be ticked by the person: nothing else counts as yes.
  if (b['consentTerms'] !== true) problems.consentTerms = 'Tick this box to agree to the Terms and the Refund policy.';
  if (b['consentStartNow'] !== true) problems.consentStartNow = 'Tick this box so we can start your plan once you have paid.';

  const shown = b['shownUsdCents'];
  if (Object.keys(problems).length > 0 || plan === null || (billing !== 'monthly' && billing !== 'yearly')) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    input: {
      plan,
      billing,
      extraStorageBlocks: blocks as number,
      currency,
      name,
      email,
      organisation,
      country: country as string,
      note,
      consentTerms: true,
      consentStartNow: true,
      consentNews: b['consentNews'] === true,
      shownUsdCents: typeof shown === 'number' && Number.isInteger(shown) && shown >= 0 ? shown : -1,
    },
  };
}

/** "Pro", "Team of 5", "Custom team of 80". */
export function planLabel(plan: 'pro' | 'team', seats: number | null, custom = false): string {
  if (plan === 'pro') return 'Pro';
  return `${custom ? 'Custom team' : 'Team'} of ${String(seats ?? 0)}`;
}

/** Every day an order or invitation is shown with, in words. */
export function daysWord(n: number): string {
  return n === 1 ? '1 day' : `${String(n)} days`;
}
