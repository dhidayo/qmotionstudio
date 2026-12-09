import { describe, expect, it } from 'vitest';
import { GB } from './catalogue';
import {
  DAY_MS, canStartTrial, daysLeft, normaliseEmail, parseTrialStatus, planWithTrial, reminderAt, reminderDue,
  reminderEmailDue, storageAccess, trialActive, trialEndsAt, trialStatus, type Trial,
} from './trial';

const START = Date.parse('2026-12-09T10:00:00Z');
const trial: Trial = { userId: 'u1', startedAt: START, endsAt: trialEndsAt(START), reminderSentAt: null };

describe('the 7-day Pro trial (D-188)', () => {
  it('lasts seven days from the tap', () => {
    expect(trial.endsAt - trial.startedAt).toBe(7 * DAY_MS);
    expect(trialActive(trial, START)).toBe(true);
    expect(trialActive(trial, trial.endsAt - 1)).toBe(true);
    expect(trialActive(trial, trial.endsAt)).toBe(false);
    expect(trialActive(null, START)).toBe(false);
  });

  it('is one per account and one per email address, and never for a paid plan', () => {
    const base = { signedIn: true, paidPlan: 'free' as const, hadTrialOnAccount: false, hadTrialOnEmail: false };
    expect(canStartTrial(base)).toEqual({ ok: true });
    expect(canStartTrial({ ...base, signedIn: false })).toEqual({ ok: false, reason: 'signed-out' });
    expect(canStartTrial({ ...base, hadTrialOnAccount: true })).toEqual({ ok: false, reason: 'trial-used' });
    expect(canStartTrial({ ...base, hadTrialOnEmail: true })).toEqual({ ok: false, reason: 'trial-used' });
    expect(canStartTrial({ ...base, paidPlan: 'pro' })).toEqual({ ok: false, reason: 'already-paid' });
    expect(canStartTrial({ ...base, paidPlan: 'team' })).toEqual({ ok: false, reason: 'already-paid' });
  });

  it('knows an address however it is typed', () => {
    expect(normaliseEmail('  Ada.Lovelace+trial@Example.COM ')).toBe('ada.lovelace@example.com');
    expect(normaliseEmail('a.d.a+x@gmail.com')).toBe('ada@gmail.com');
    expect(normaliseEmail('ADA@googlemail.com')).toBe('ada@gmail.com');
    expect(normaliseEmail('+only@example.com')).toBe('+only@example.com');
    expect(normaliseEmail('not an address')).toBe('not an address');
  });

  it('is due its reminder on day 5, two days before the end, and emails once', () => {
    expect(reminderAt(trial)).toBe(START + 5 * DAY_MS);
    expect(reminderDue(trial, START + 5 * DAY_MS - 1)).toBe(false);
    expect(reminderDue(trial, START + 5 * DAY_MS)).toBe(true);
    expect(daysLeft(trial, START + 5 * DAY_MS)).toBe(2);
    expect(reminderDue(trial, trial.endsAt)).toBe(false);
    expect(reminderEmailDue(trial, START + 5 * DAY_MS)).toBe(true);
    expect(reminderEmailDue({ ...trial, reminderSentAt: START + 5 * DAY_MS }, START + 6 * DAY_MS)).toBe(false);
    // The studio's notice still shows after the email has gone.
    expect(reminderDue({ ...trial, reminderSentAt: START + 5 * DAY_MS }, START + 6 * DAY_MS)).toBe(true);
  });

  it('is Pro while it runs and Free once it ends, with nothing to run', () => {
    expect(planWithTrial('free', trial, START + DAY_MS)).toBe('pro');
    expect(planWithTrial('free', trial, trial.endsAt)).toBe('free');
    expect(planWithTrial('free', null, START)).toBe('free');
    // A paid plan stands, trial or not.
    expect(planWithTrial('team', trial, START + DAY_MS)).toBe('team');
    expect(planWithTrial('pro', trial, trial.endsAt + DAY_MS)).toBe('pro');
  });

  it('gives 5 GB of storage during the trial', () => {
    const during = storageAccess({ paidPlan: 'free', trial, usedBytes: 4.9 * GB, now: START + DAY_MS });
    expect(during).toEqual({ limitBytes: 5 * GB, canRead: true, canUpload: true, readOnlyUntil: null });
    expect(storageAccess({ paidPlan: 'free', trial, usedBytes: 5 * GB, now: START + DAY_MS }).canUpload).toBe(false);
  });

  it('keeps files over 1 GB readable for 30 days after the end, with no new uploads', () => {
    const until = trial.endsAt + 30 * DAY_MS;
    const after = storageAccess({ paidPlan: 'free', trial, usedBytes: 3 * GB, now: trial.endsAt + DAY_MS });
    expect(after).toEqual({ limitBytes: 1 * GB, canRead: true, canUpload: false, readOnlyUntil: until });
    expect(storageAccess({ paidPlan: 'free', trial, usedBytes: 3 * GB, now: until - 1 }).canRead).toBe(true);
    expect(storageAccess({ paidPlan: 'free', trial, usedBytes: 3 * GB, now: until }).canRead).toBe(false);
    // Under Free's 1 GB, Free as usual.
    expect(storageAccess({ paidPlan: 'free', trial, usedBytes: 0.5 * GB, now: trial.endsAt + DAY_MS }))
      .toEqual({ limitBytes: 1 * GB, canRead: true, canUpload: true, readOnlyUntil: null });
    // An upgrade lifts it at once.
    expect(storageAccess({ paidPlan: 'pro', trial, usedBytes: 3 * GB, now: trial.endsAt + DAY_MS }))
      .toEqual({ limitBytes: 20 * GB, canRead: true, canUpload: true, readOnlyUntil: null });
    expect(storageAccess({ paidPlan: 'team', seats: 5, trial: null, usedBytes: 0, now: START }).limitBytes).toBe(125 * GB);
  });

  it('tells the studio where the trial stands', () => {
    expect(trialStatus(null, true, START)).toEqual({ state: 'none', canStart: true });
    const day5 = trialStatus(trial, false, START + 5 * DAY_MS + 60_000);
    expect(day5).toMatchObject({ state: 'active', daysLeft: 2, reminderDue: true, endsAt: trial.endsAt });
    expect(trialStatus(trial, false, trial.endsAt)).toMatchObject({ state: 'ended', daysLeft: 0, reminderDue: false });
    expect(parseTrialStatus(JSON.parse(JSON.stringify(day5)))).toEqual(day5);
    expect(parseTrialStatus({ state: 'active' })).toBeNull();
    expect(parseTrialStatus('<!doctype html>')).toBeNull();
  });
});
