import { describe, expect, it } from 'vitest';
import { GB } from '@/plans/catalogue';
import { formatBytes, parseStorageReport, renewLink, usedNote, usedPercent } from './storage';

const design = { id: 'd1', name: 'Poster', updatedAt: 1_000, bytes: 2_500_000 };
const report = {
  usedBytes: 800_000_000, limitBytes: GB, ownBytes: 800_000_000, sharedAllowance: false, designCount: 1,
  largest: [design],
  risk: { kind: 'plan', plan: 'pro', ended: false, endsAt: 5_000, trimAt: 9_000, keepBytes: GB, designs: [design], bytes: 2_500_000 },
};

describe('the storage panel’s answer (D-223)', () => {
  it('reads a whole answer, with and without designs at risk', () => {
    expect(parseStorageReport(report)).toEqual(report);
    expect(parseStorageReport({ ...report, risk: null })?.risk).toBeNull();
    expect(parseStorageReport({ ...report, risk: undefined })?.risk).toBeNull();
  });

  it('refuses anything that is not one', () => {
    expect(parseStorageReport(null)).toBeNull();
    expect(parseStorageReport({ ...report, usedBytes: '1' })).toBeNull();
    expect(parseStorageReport({ ...report, largest: [{ ...design, bytes: null }] })).toBeNull();
    expect(parseStorageReport({ ...report, risk: { ...report.risk, kind: 'other' } })).toBeNull();
    expect(parseStorageReport({ ...report, risk: { ...report.risk, designs: 'all' } })).toBeNull();
    expect(parseStorageReport({ ...report, risk: { ...report.risk, plan: 'gold' } })).toBeNull();
  });

  it('writes sizes in the thousands the allowances use, so 1 GB is the allowance’s 1 GB', () => {
    expect(formatBytes(0)).toBe('0 KB');
    expect(formatBytes(300)).toBe('1 KB');
    expect(formatBytes(12_400)).toBe('12 KB');
    expect(formatBytes(3_420_000)).toBe('3.4 MB');
    expect(formatBytes(800_000_000)).toBe('800.0 MB');
    expect(formatBytes(312_000_000)).toBe('312.0 MB');
    expect(formatBytes(GB)).toBe('1 GB');
    expect(formatBytes(1_254_000_000)).toBe('1.25 GB');
    expect(formatBytes(20 * GB)).toBe('20 GB');
  });

  it('says by how much the allowance is passed, never a capped 100%', () => {
    expect(usedNote(800_000_000, GB)).toBe('80%');
    expect(usedNote(GB, GB)).toBe('100%');
    expect(usedNote(1_400_000_000, GB)).toBe('400.0 MB over');
    expect(usedNote(23 * GB, 20 * GB)).toBe('3 GB over');
  });

  it('sends a team’s owner to renew the team, anyone else to the plans, and a trial to Pro', () => {
    expect(renewLink({ kind: 'plan', plan: 'team' })).toEqual({ href: '/team/plan', words: 'Renew your team' });
    expect(renewLink({ kind: 'plan', plan: 'pro' })).toEqual({ href: '/pricing', words: 'Renew your plan' });
    expect(renewLink({ kind: 'trial', plan: 'pro' })).toEqual({ href: '/order?plan=pro&billing=monthly', words: 'Order Pro' });
  });

  it('fills the bar from 0 to 100 and no further', () => {
    expect(usedPercent(0, GB)).toBe(0);
    expect(usedPercent(GB / 4, GB)).toBe(25);
    expect(usedPercent(2 * GB, GB)).toBe(100);
    expect(usedPercent(5, 0)).toBe(100);
  });
});
