import { PROJECT_ID_PATTERN, type CloudProjectSummary } from '@/cloud/rules';
import type { StoredProject } from '@/persist/db';

/**
 * An address for each design (D-213, D-214), the pure part: which design or
 * new design a studio address asks for, what the address should say once it
 * is open, and where a linked design is found. Tested in Node; `useRestore`
 * acts on it.
 *
 *   /studio?project=<id>   the person's own design with that id
 *   /studio?new=image      a new image, as the menu's New image
 *   /studio?new=video      a new video, as the menu's New video
 *
 * The links that were there before keep their meaning and are left alone:
 * `?template=` and `?scene=` (src/dev/renderParams.ts) start fresh from what
 * they name, and `?design=…&comment=…` opens a team design
 * (src/ui/team/TeamDesignsHost.tsx), which takes the address back itself.
 */

export type StudioLink =
  | { readonly kind: 'project'; readonly id: string }
  | { readonly kind: 'new'; readonly mode: 'showcase' | 'motionAd' }
  | null;

/** Parameters that belong to other links: while one is in the address, it is theirs. */
const OTHER_LINKS = ['template', 'scene', 'design'] as const;

const othersLink = (params: URLSearchParams): boolean => OTHER_LINKS.some((name) => params.has(name));

/** What the address asks the studio to open; null for a plain visit or another kind of link. */
export function studioLinkOf(search: string): StudioLink {
  const params = new URLSearchParams(search);
  if (othersLink(params)) return null;
  const wanted = params.get('new');
  if (wanted === 'image') return { kind: 'new', mode: 'showcase' };
  if (wanted === 'video') return { kind: 'new', mode: 'motionAd' };
  const id = params.get('project');
  if (id !== null && PROJECT_ID_PATTERN.test(id)) return { kind: 'project', id };
  return null;
}

/**
 * The address the studio should show with this design open: `?project=<id>`
 * for the person's own design, nothing for a team design someone else shared
 * (null as `projectId`), and never `new=`, so a reload does not start a
 * second new design. Other parameters stay. Null when the address is another
 * link's to change, or already right.
 */
export function addressFor(where: { readonly pathname: string; readonly search: string; readonly hash: string }, projectId: string | null): string | null {
  const params = new URLSearchParams(where.search);
  if (othersLink(params)) return null;
  const before = params.toString();
  params.delete('new');
  if (projectId === null) params.delete('project');
  else params.set('project', projectId);
  const after = params.toString();
  if (after === before) return null;
  return `${where.pathname}${after === '' ? '' : `?${after}`}${where.hash}`;
}

/** Where a linked design is: on this device, in the account only, or nowhere this person may open. */
export type LinkedDesign =
  | { readonly where: 'device'; readonly stored: StoredProject }
  | { readonly where: 'account'; readonly summary: CloudProjectSummary }
  | { readonly where: 'offline' }
  /** In the Bin (D-220): the studio says so and offers Restore. */
  | { readonly where: 'bin'; readonly name: string; readonly binnedAt: number }
  | { readonly where: 'missing' };

export type FindDeps = {
  readonly readProject: (id: string) => Promise<StoredProject | null>;
  /** Who is signed in to the account, once known; null signed out. */
  readonly account: () => Promise<string | null>;
  /** Whose design this device's copy is, by the account's team links (D-202); null when it is no team design. */
  readonly teamOwnerOf: (account: string, id: string) => Promise<string | null>;
  /** The account's designs, or 'offline' when they cannot be asked for. */
  readonly accountDesigns: () => Promise<readonly CloudProjectSummary[] | 'offline'>;
  /** Whether the account's copy is newer than this device's (as the Switch project dialog asks). */
  readonly accountIsNewer: (id: string, version: number) => Promise<boolean>;
  /** The design in the Bin, on this device or in the account (D-220), or null. */
  readonly inBin?: (id: string) => Promise<{ readonly name: string; readonly binnedAt: number } | null>;
};

/**
 * Finds the person's own design with this id. On this device it opens from
 * here, unless the account has a newer version; only in the account, signed
 * in, it comes down as the Switch project dialog brings it. A copy of a
 * team design someone else shared is never "theirs": it is not found, so a
 * link can never open another person's design.
 */
export async function findLinkedDesign(id: string, deps: FindDeps): Promise<LinkedDesign> {
  const [stored, account] = await Promise.all([deps.readProject(id), deps.account()]);
  if (account !== null) {
    const owner = await deps.teamOwnerOf(account, id);
    if (owner !== null && owner !== account) return { where: 'missing' };
  }
  const binned = deps.inBin === undefined ? null : await deps.inBin(id).catch(() => null);
  if (binned !== null) return { where: 'bin', name: binned.name, binnedAt: binned.binnedAt };
  if (account === null) return stored === null ? { where: 'missing' } : { where: 'device', stored };
  const listed = await deps.accountDesigns();
  if (listed === 'offline') return stored === null ? { where: 'offline' } : { where: 'device', stored };
  const summary = listed.find((design) => design.id === id);
  if (stored === null) return summary === undefined ? { where: 'missing' } : { where: 'account', summary };
  if (summary !== undefined && await deps.accountIsNewer(id, summary.currentVersion)) return { where: 'account', summary };
  return { where: 'device', stored };
}
