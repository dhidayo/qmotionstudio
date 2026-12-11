import type { Account } from '../account/account';
import { parsePlan } from '../entitlements/plan';

/**
 * A team licence that has ended (D-201), and what export says about it.
 *
 * When the team plan's end date passes, everyone on the team, the owner
 * included, is on Free without anything running: their stored plan is still
 * Team, with an end date in the past (`effectivePlan`). An ordinary Free
 * account is told about Pro; someone whose team licence ended is told why
 * their Pro designs stopped exporting, and who can renew it.
 */

export type TeamLapse = {
  /** When the licence ended, in ms. */
  readonly endedAt: number;
  /** The owner renews it; a member asks the owner. */
  readonly owner: boolean;
};

/** The end of a Team plan stored on this account, if it has passed; null for anything else. */
export function teamEndedAt(account: Pick<Account, 'plan' | 'planEndsAt'> | null, now: number): number | null {
  if (account === null || parsePlan(account.plan) !== 'team' || account.planEndsAt === null) return null;
  const ends = new Date(account.planEndsAt).getTime();
  if (!Number.isFinite(ends)) return now;
  return ends <= now ? ends : null;
}

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** "3 January 2027". */
export function lapseDay(ms: number): string {
  return day.format(ms);
}

/**
 * What the export window says instead of Free's note, and whether it offers
 * the pricing page (the owner can renew; a member cannot).
 */
export function lapsedExportMessage(lapse: TeamLapse): { readonly text: string; readonly renew: boolean } {
  const when = lapseDay(lapse.endedAt);
  return lapse.owner
    ? { text: `Your team’s licence ended on ${when}. Renew it to export Pro designs again.`, renew: true }
    : { text: `Your team’s licence ended on ${when}, so Pro designs can’t be exported. Ask your team owner to renew it.`, renew: false };
}

/** In place of Free's watermark note, for an export with nothing Pro in it. */
export function lapsedWatermarkMessage(lapse: TeamLapse): string {
  const when = lapseDay(lapse.endedAt);
  return lapse.owner
    ? `Your team’s licence ended on ${when}, so exports carry the small watermark.`
    : `Your team’s licence ended on ${when}, so exports carry the small watermark. Ask your team owner to renew it.`;
}

/** The same, for a picture larger than Free saves. */
export function lapsedSizeMessage(lapse: TeamLapse, freeShortEdge: number): string {
  const when = lapseDay(lapse.endedAt);
  return lapse.owner
    ? `Your team’s licence ended on ${when}, so pictures go up to ${String(freeShortEdge)} pixels on the short side. Renew it to save up to 4K again.`
    : `Your team’s licence ended on ${when}, so pictures go up to ${String(freeShortEdge)} pixels on the short side. Ask your team owner to renew it.`;
}

/**
 * Why a team design cannot be changed or commented on (D-202): the team's
 * licence ended. Team designs stay readable; the sharer keeps their own.
 */
export function lapsedTeamDesignMessage(lapse: TeamLapse): string {
  const when = lapseDay(lapse.endedAt);
  return lapse.owner
    ? `Your team’s licence ended on ${when}, so team designs are read-only. Renew it to change them again.`
    : `Your team’s licence ended on ${when}, so team designs are read-only. Ask your team owner to renew it.`;
}
