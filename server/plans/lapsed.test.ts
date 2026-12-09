import { describe, expect, it } from 'vitest';
import { GB } from '../../src/plans/catalogue';
import { DAY_MS, lapsedSchedule, lapsedStep, type LapsedState } from '../../src/plans/trial';
import { memoryDb, type MemoryDb } from './_test/memoryDb';
import { lapsedFilesEmail, type Email } from './emails';
import { runDailyPlanJobs } from './jobs';
import type { CloudStorage } from './storage';
import { NO_CLOUD_STORAGE } from './storage';
import { listTrials, startTrial } from './trials';

/**
 * A lapsed trial's files (the owner, D-189): readable for 30 days after the
 * trial ends; emails 7 days and 1 day before those 30 days end; then the
 * online copies above Free's 1 GB are deleted. Projects on a device are never
 * touched (cloud storage is the only thing this reaches).
 */

const START = Date.parse('2026-12-09T09:00:00Z');
const ENDS = START + 7 * DAY_MS;
const UNTIL = ENDS + 30 * DAY_MS;

describe('the schedule', () => {
  it('puts the emails 7 days and 1 day before the 30 days end, and the deletion at the end', () => {
    expect(lapsedSchedule(ENDS)).toEqual({
      readableUntil: UNTIL,
      firstWarningAt: UNTIL - 7 * DAY_MS,
      lastWarningAt: UNTIL - DAY_MS,
      deleteAt: UNTIL,
    });
    // In days from the trial's end: 23, 29 and 30.
    expect((lapsedSchedule(ENDS).firstWarningAt - ENDS) / DAY_MS).toBe(23);
    expect((lapsedSchedule(ENDS).lastWarningAt - ENDS) / DAY_MS).toBe(29);
  });

  const state = (over: Partial<LapsedState> = {}): LapsedState => ({
    endsAt: ENDS, readOnlyUntil: UNTIL, warned7At: null, warned1At: null, closedAt: null, ...over,
  });

  it('does one step at a time, in order', () => {
    expect(lapsedStep(state(), ENDS + DAY_MS)).toBeNull();
    expect(lapsedStep(state(), UNTIL - 7 * DAY_MS - 1)).toBeNull();
    expect(lapsedStep(state(), UNTIL - 7 * DAY_MS)).toBe('warn-7');
    expect(lapsedStep(state({ warned7At: 1 }), UNTIL - 3 * DAY_MS)).toBeNull();
    expect(lapsedStep(state({ warned7At: 1 }), UNTIL - DAY_MS)).toBe('warn-1');
    expect(lapsedStep(state({ warned7At: 1, warned1At: 2 }), UNTIL - 1)).toBeNull();
    expect(lapsedStep(state({ warned7At: 1, warned1At: 2 }), UNTIL)).toBe('delete');
  });

  it('never sends two emails at once after a missed day, and deletes on time whatever was sent', () => {
    expect(lapsedStep(state(), UNTIL - DAY_MS + 60_000)).toBe('warn-1');
    expect(lapsedStep(state(), UNTIL + DAY_MS)).toBe('delete');
  });

  it('has nothing to do under 1 GB, or once closed', () => {
    expect(lapsedStep(state({ readOnlyUntil: null }), UNTIL)).toBeNull();
    expect(lapsedStep(state({ closedAt: UNTIL }), UNTIL + DAY_MS)).toBeNull();
  });
});

type Deleted = { userId: string; keepBytes: number };

function fakeStorage(bytes: Record<string, number>, deleted: Deleted[]): CloudStorage {
  return {
    usedBytes: (userId) => Promise.resolve(bytes[userId] ?? 0),
    deleteAbove: (userId, keepBytes) => {
      deleted.push({ userId, keepBytes });
      return Promise.resolve({ deletedBytes: Math.max(0, (bytes[userId] ?? 0) - keepBytes) });
    },
  };
}

async function setUp(): Promise<MemoryDb> {
  const db = memoryDb();
  db.sqlite.exec(`insert into "user" ("id", "name", "email", "plan") values
    ('u-big', 'Big', 'big@example.test', 'free'), ('u-small', 'Small', 'small@example.test', 'free'),
    ('u-upgraded', 'Up', 'up@example.test', 'free'), ('u-gone', 'Gone', 'gone@example.test', 'free')`);
  for (const id of ['u-big', 'u-small', 'u-upgraded', 'u-gone']) {
    await startTrial(db, { id, email: `${id}@example.test`, paidPlan: 'free' }, START);
  }
  return db;
}

describe('the daily job, through 30 days after the trial', () => {
  it('emails at 7 days and 1 day before, then deletes the copies above 1 GB, each once', async () => {
    const db = await setUp();
    const sent: { userId: string; email: Email }[] = [];
    const deleted: Deleted[] = [];
    const storage = fakeStorage({ 'u-big': 4 * GB, 'u-small': 0.5 * GB, 'u-upgraded': 3 * GB, 'u-gone': 2 * GB }, deleted);
    const run = (now: number) => runDailyPlanJobs(db, {
      fetch: () => Promise.reject(new TypeError('offline')),
      now,
      appUrl: 'https://studio.example.test',
      sendEmail: (userId, email) => { sent.push({ userId, email }); return Promise.resolve(); },
      storage,
    });

    // The trial ends: three are over 1 GB and get 30 days; one is under and has nothing to do.
    expect(await run(ENDS)).toMatchObject({ trialsSettled: 4, graceWarningsSent: 0 });
    // Meanwhile one upgrades and one account is deleted.
    db.sqlite.exec(`update "user" set "plan" = 'pro' where "id" = 'u-upgraded'`);
    db.sqlite.exec(`delete from "user" where "id" = 'u-gone'`);

    expect(await run(UNTIL - 8 * DAY_MS)).toMatchObject({ graceWarningsSent: 0, graceDeletions: 0 });
    // A week before: the upgraded and the deleted accounts are closed without a word; Big is warned.
    expect(await run(UNTIL - 7 * DAY_MS)).toMatchObject({ graceWarningsSent: 1, graceClosedWithoutDeleting: 2 });
    expect(sent.map((s) => [s.userId, s.email.subject])).toEqual([['u-big', 'Your online files over 1 GB are deleted in 7 days']]);
    expect(await run(UNTIL - 6 * DAY_MS)).toMatchObject({ graceWarningsSent: 0 });
    // The day before.
    expect(await run(UNTIL - DAY_MS)).toMatchObject({ graceWarningsSent: 1 });
    expect(sent[1]?.email.subject).toBe('Your online files over 1 GB are deleted tomorrow');
    expect(deleted).toEqual([]);
    // The 30 days end: the copies above 1 GB go, keeping 1 GB.
    expect(await run(UNTIL)).toMatchObject({ graceDeletions: 1 });
    expect(deleted).toEqual([{ userId: 'u-big', keepBytes: 1 * GB }]);
    expect(await run(UNTIL + DAY_MS)).toMatchObject({ graceDeletions: 0, graceWarningsSent: 0 });
    expect(sent).toHaveLength(2);

    const listed = Object.fromEntries((await listTrials(db, { state: 'all', now: UNTIL + DAY_MS })).map((t) => [t.userId, t]));
    expect(listed['u-big']).toMatchObject({ readOnlyUntil: UNTIL, graceWarned7At: UNTIL - 7 * DAY_MS, graceWarned1At: UNTIL - DAY_MS, graceOutcome: 'deleted', graceClosedAt: UNTIL });
    expect(listed['u-small']).toMatchObject({ readOnlyUntil: null, graceOutcome: null });
    expect(listed['u-upgraded']).toMatchObject({ graceOutcome: 'upgraded' });
    expect(listed['u-gone']).toMatchObject({ graceOutcome: 'account-gone' });
  });

  it('keeps Free’s allowance as the admin has set it', async () => {
    const db = await setUp();
    db.sqlite.exec(`insert into "plan_price_override" ("key", "value", "updated_at") values ('free.storageGb', 2, 0)`);
    const deleted: Deleted[] = [];
    const deps = { fetch: () => Promise.reject(new TypeError('offline')), appUrl: 'https://studio.example.test', sendEmail: () => Promise.resolve(), storage: fakeStorage({ 'u-big': 4 * GB }, deleted) };
    await runDailyPlanJobs(db, { ...deps, now: ENDS });
    await runDailyPlanJobs(db, { ...deps, now: UNTIL });
    expect(deleted).toEqual([{ userId: 'u-big', keepBytes: 2 * GB }]);
  });

  it('tries a failed email again the next day, and deletes on time all the same', async () => {
    const db = await setUp();
    const deleted: Deleted[] = [];
    const base = { fetch: () => Promise.reject(new TypeError('offline')), appUrl: 'https://studio.example.test', storage: fakeStorage({ 'u-big': 4 * GB }, deleted) };
    await runDailyPlanJobs(db, { ...base, now: ENDS, sendEmail: () => Promise.resolve() });
    expect(await runDailyPlanJobs(db, { ...base, now: UNTIL - 7 * DAY_MS, sendEmail: () => Promise.reject(new Error('mail down')) }))
      .toMatchObject({ graceWarningsSent: 0, graceWarningFailures: 1 });
    expect(await runDailyPlanJobs(db, { ...base, now: UNTIL - 6 * DAY_MS, sendEmail: () => Promise.resolve() }))
      .toMatchObject({ graceWarningsSent: 1 });
    expect(await runDailyPlanJobs(db, { ...base, now: UNTIL, sendEmail: () => Promise.reject(new Error('mail down')) }))
      .toMatchObject({ graceDeletions: 1 });
  });

  it('does nothing today: no cloud storage means nothing over 1 GB, no emails and nothing deleted', async () => {
    const db = await setUp();
    const sent: Email[] = [];
    const deps = { fetch: () => Promise.reject(new TypeError('offline')), appUrl: 'https://studio.example.test', sendEmail: (_: string, email: Email) => { sent.push(email); return Promise.resolve(); } };
    await runDailyPlanJobs(db, { ...deps, now: ENDS });
    for (const day of [23, 29, 30, 31]) {
      expect(await runDailyPlanJobs(db, { ...deps, now: ENDS + day * DAY_MS })).toMatchObject({ graceWarningsSent: 0, graceDeletions: 0 });
    }
    expect(sent).toEqual([]);
    expect(await NO_CLOUD_STORAGE.usedBytes('u-big')).toBe(0);
    expect(await NO_CLOUD_STORAGE.deleteAbove('u-big', GB)).toEqual({ deletedBytes: 0 });
  });

  it('writes the emails in plain words: what goes, what stays, and that devices are not touched', () => {
    const week = lapsedFilesEmail({ deleteAt: UNTIL, days: 7, appUrl: 'https://studio.example.test' });
    expect(week.text).toContain('On Friday 15 January (in 7 days), the online copies above 1 GB will be deleted.');
    expect(week.text).toContain('Projects on your own devices are not touched.');
    expect(week.html).toContain('href="https://studio.example.test/order?plan=pro');
    expect(week.html).not.toMatch(/<script/i);
    expect(lapsedFilesEmail({ deleteAt: UNTIL, days: 1, appUrl: 'https://studio.example.test' }).text).toContain('(tomorrow)');
  });
});
