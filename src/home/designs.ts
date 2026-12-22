import type { DesignSummary } from '@/persist/summaries';
import type { CloudProjectSummary } from '@/cloud/rules';
import { picturePath, type DesignLook } from '@/cloud/pictures';
import type { TeamDesignSummary } from '@/cloud/teamDesigns';
import { needsBackUp, whereSaved, type WhereSaved } from './where';

/**
 * "Continue editing" (D-213, D-216): the person's own designs, this device's
 * and the account's merged into one list in true time order. The studio's
 * list puts designs only in the account last, whatever their age; here a
 * design edited on another device this morning comes before one edited here
 * last week. Pure: the page gathers the facts.
 */

export const CONTINUE_LIMIT = 8;

export type HomeDesign = {
  readonly id: string;
  readonly name: string;
  /** When it was last changed, here or in the account, whichever is later. */
  readonly at: number;
  readonly where: WhereSaved;
  /** On this device: its summary (mode, shape, picture). Null when only in the account. */
  readonly summary: DesignSummary | null;
  /** What the account says of it (D-221): kind, shape and picture. Null when the account has not listed it. */
  readonly account: AccountLook | null;
};

/**
 * A design as the account lists it (D-221): its kind and shape, and where
 * its picture is with the picture's SHA-256 (so a new picture is fetched
 * again), or null when the account has none.
 */
export type AccountLook = DesignLook & { readonly picture: { readonly address: string; readonly hash: string } | null };

/** From the account's list of the person's own designs. */
export function accountLook(entry: Pick<CloudProjectSummary, 'id' | 'mode' | 'aspect' | 'picture'>): AccountLook {
  return {
    mode: entry.mode ?? null,
    aspect: entry.aspect ?? null,
    picture: typeof entry.picture === 'string' && entry.picture !== '' ? { address: picturePath(entry.id), hash: entry.picture } : null,
  };
}

/** From the team's list (D-202): the picture is read through the team's address, in its sharer's space. */
export function teamAccountLook(design: TeamDesignSummary): AccountLook {
  return {
    mode: design.mode ?? null,
    aspect: design.aspect ?? null,
    picture: typeof design.picture === 'string' && design.picture !== '' ? { address: picturePath(design.projectId, design.ownerId), hash: design.picture } : null,
  };
}

export type DesignFacts = {
  readonly signedIn: boolean;
  /** This device's designs (summaries), team copies already left out. */
  readonly device: readonly DesignSummary[];
  /** The account's own designs, or null when not asked (signed out) or not answered (no connection). */
  readonly account: readonly CloudProjectSummary[] | null;
  /** Cloud sync marks by design id: when this device last sent or fetched it. */
  readonly synced: ReadonlyMap<string, number>;
  /** The ids of the person's own designs that are shared with their team. */
  readonly shared: ReadonlySet<string>;
};

export function mergeDesigns(facts: DesignFacts): HomeDesign[] {
  const listed = new Map((facts.account ?? []).map((entry) => [entry.id, entry]));
  const merged: HomeDesign[] = facts.device.map((summary) => {
    const cloud = listed.get(summary.id);
    return {
      id: summary.id,
      name: summary.name,
      at: Math.max(summary.savedAt, cloud?.updatedAt ?? 0),
      where: whereSaved({
        signedIn: facts.signedIn,
        savedAt: summary.savedAt,
        syncedAt: facts.synced.get(summary.id) ?? null,
        inAccountList: facts.account === null ? null : cloud !== undefined,
        shared: facts.shared.has(summary.id),
      }),
      summary,
      account: cloud === undefined ? null : accountLook(cloud),
    };
  });
  if (facts.signedIn) {
    const here = new Set(facts.device.map((summary) => summary.id));
    for (const cloud of facts.account ?? []) {
      if (here.has(cloud.id)) continue;
      merged.push({
        id: cloud.id,
        name: cloud.name,
        at: cloud.updatedAt,
        where: whereSaved({ signedIn: true, savedAt: null, syncedAt: null, inAccountList: true, shared: facts.shared.has(cloud.id) }),
        summary: null,
        account: accountLook(cloud),
      });
    }
  }
  return merged.sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
}

/** The designs Back up now sends: on this device, with their latest changes here alone. */
export function designsToBackUp(designs: readonly HomeDesign[]): HomeDesign[] {
  return designs.filter((design) => design.summary !== null && needsBackUp(design.where));
}

/** A design's link into the studio (D-214's deep link). */
export function designHref(id: string): string {
  return `/studio?project=${encodeURIComponent(id)}`;
}

/** A shared team design's link (D-202). */
export function teamDesignHref(ownerId: string, projectId: string): string {
  return `/studio?${new URLSearchParams({ design: `${ownerId}.${projectId}` }).toString()}`;
}
