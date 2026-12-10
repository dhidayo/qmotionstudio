import { describe, expect, it } from 'vitest';
import { DEFAULT_CATALOGUE } from '../plans/catalogue';
import { DAY_MS } from '../plans/trial';
import {
  CONSENT_TEXT, REFERENCE_PATTERN, addPeriod, checkOrderInput, cleanText, makeReference, nextStatus, normaliseReference, orderDay,
  paidPeriod, renewalStep, unpaidStep,
} from './order';

const valid = {
  plan: 'team', seats: 5, billing: 'yearly', extraStorageBlocks: 2, currency: 'GBP', name: 'Ada Buyer', email: 'Ada@Example.test',
  organisation: '', country: 'GB', note: '', consentTerms: true, consentStartNow: true, consentNews: false, shownUsdCents: 28_500,
};

describe('the order form (D-190)', () => {
  it('accepts a complete order and tidies what was typed', () => {
    const result = checkOrderInput({ ...valid, name: '  Ada\u0007 Buyer ' }, DEFAULT_CATALOGUE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.plan).toEqual({ kind: 'team', seats: 5 });
    expect(result.input.email).toBe('ada@example.test');
    expect(result.input.name).toBe('Ada  Buyer');
  });

  it('refuses an order unless both required boxes are ticked, and never takes a tick for granted', () => {
    const result = checkOrderInput({ ...valid, consentTerms: 'true', consentStartNow: undefined }, DEFAULT_CATALOGUE);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.problems).sort()).toEqual(['consentStartNow', 'consentTerms']);
  });

  it('keeps product news unticked unless it is ticked', () => {
    const result = checkOrderInput({ ...valid, consentNews: undefined }, DEFAULT_CATALOGUE);
    expect(result.ok && result.input.consentNews).toBe(false);
  });

  it('names each field that is wrong', () => {
    const result = checkOrderInput({ plan: 'team', seats: 7, billing: 'weekly', extraStorageBlocks: -1, currency: 'XYZ', email: 'nope', country: 'ZZ' }, DEFAULT_CATALOGUE);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.problems).sort()).toEqual(
      ['billing', 'consentStartNow', 'consentTerms', 'country', 'currency', 'email', 'extraStorageBlocks', 'name', 'plan'],
    );
  });

  it('uses the owner\'s consent wording exactly', () => {
    expect(CONSENT_TEXT.terms).toBe('I agree to the Terms and the Refund policy.');
    expect(CONSENT_TEXT.startNow).toBe('I ask you to start my plan straight away and I understand that if I cancel within 14 days I will pay only for the time used.');
    expect(CONSENT_TEXT.news).toBe('Send me occasional product news. You can stop at any time.');
  });

  it('cleans control characters but can keep line breaks in a note', () => {
    expect(cleanText('a\nb\u0000c', true)).toBe('a\nb c');
    expect(cleanText('a\nb')).toBe('a b');
  });
});

describe('references', () => {
  it('are QMS- and five characters that cannot be misread', () => {
    const ref = makeReference(new Uint8Array([0, 1, 2, 30, 31]));
    expect(ref).toMatch(REFERENCE_PATTERN);
    expect(ref.slice(4)).not.toMatch(/[01OIL]/);
    expect(normaliseReference(' qms-7k4p2 ')).toBe('QMS-7K4P2');
    expect(normaliseReference('QMS-7K4P0')).toBeNull();
  });
});

describe('status changes', () => {
  it('moves only along the allowed paths', () => {
    expect(nextStatus('awaiting-payment', 'mark-paid')).toBe('paid');
    expect(nextStatus('expired', 'mark-paid')).toBe('paid');
    expect(nextStatus('paid', 'refund')).toBe('refunded');
    expect(nextStatus('awaiting-payment', 'cancel')).toBe('cancelled');
    expect(nextStatus('paid', 'cancel')).toBeNull();
    expect(nextStatus('cancelled', 'mark-paid')).toBeNull();
    expect(nextStatus('refunded', 'refund')).toBeNull();
    expect(nextStatus('awaiting-payment', 'refund')).toBeNull();
  });
});

describe('time', () => {
  const placed = Date.UTC(2026, 11, 1, 15, 30);

  it('reminds on day 5 and expires on day 8, by calendar day', () => {
    expect(orderDay(placed, placed)).toBe(1);
    expect(unpaidStep({ createdAt: placed, reminderSentAt: null }, Date.UTC(2026, 11, 4, 23))).toBeNull();
    expect(unpaidStep({ createdAt: placed, reminderSentAt: null }, Date.UTC(2026, 11, 5, 6, 17))).toBe('remind');
    expect(unpaidStep({ createdAt: placed, reminderSentAt: 1 }, Date.UTC(2026, 11, 7, 6, 17))).toBeNull();
    expect(unpaidStep({ createdAt: placed, reminderSentAt: 1 }, Date.UTC(2026, 11, 8, 6, 17))).toBe('expire');
    expect(unpaidStep({ createdAt: placed, reminderSentAt: null }, Date.UTC(2026, 11, 9))).toBe('expire');
  });

  it('adds a calendar month or year, keeping to the month\'s last day', () => {
    expect(new Date(addPeriod(Date.UTC(2027, 0, 31), 'monthly')).toISOString()).toBe('2027-02-28T00:00:00.000Z');
    expect(new Date(addPeriod(Date.UTC(2028, 1, 29), 'yearly')).toISOString()).toBe('2029-02-28T00:00:00.000Z');
    expect(new Date(addPeriod(Date.UTC(2026, 11, 9), 'monthly')).toISOString()).toBe('2027-01-09T00:00:00.000Z');
  });

  it('starts a paid period on the day of payment, or where the same plan still running ends', () => {
    const paid = Date.UTC(2026, 11, 9);
    expect(new Date(paidPeriod({ paidAt: paid, billing: 'monthly', runningUntil: null }).endsAt).toISOString()).toBe('2027-01-09T23:59:59.000Z');
    const running = Date.UTC(2026, 11, 14, 23, 59, 59);
    const renewal = paidPeriod({ paidAt: paid, billing: 'yearly', runningUntil: running });
    expect(renewal.startsAt).toBe(running);
    expect(new Date(renewal.endsAt).toISOString()).toBe('2027-12-14T23:59:59.000Z');
    // An end already past is not continued.
    expect(paidPeriod({ paidAt: paid, billing: 'monthly', runningUntil: paid - DAY_MS }).startsAt).toBe(paid);
  });

  it('sends one renewal reminder at a time, 7 days and then 1 day before', () => {
    const ends = Date.UTC(2027, 0, 9, 23, 59, 59);
    expect(renewalStep({ endsAt: ends, sent7At: null, sent1At: null }, ends - 8 * DAY_MS)).toBeNull();
    expect(renewalStep({ endsAt: ends, sent7At: null, sent1At: null }, ends - 6 * DAY_MS)).toBe(7);
    expect(renewalStep({ endsAt: ends, sent7At: 1, sent1At: null }, ends - 3 * DAY_MS)).toBeNull();
    expect(renewalStep({ endsAt: ends, sent7At: 1, sent1At: null }, ends - DAY_MS / 2)).toBe(1);
    // A missed 7-day email inside the last day sends only the 1-day one.
    expect(renewalStep({ endsAt: ends, sent7At: null, sent1At: null }, ends - DAY_MS / 2)).toBe(1);
    expect(renewalStep({ endsAt: ends, sent7At: 1, sent1At: 1 }, ends + 1)).toBeNull();
  });
});
