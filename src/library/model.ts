import type { Aspect } from '@/core/types';
import type { ProjectMode } from '@/document/types';
import type { CloudProjectSummary } from '@/cloud/rules';
import type { TeamDesignSummary } from '@/cloud/teamDesigns';
import type { DesignSummary } from '@/persist/summaries';
import { designHref, teamDesignHref, type HomeDesign } from '@/home/designs';
import type { WhereSaved } from '@/home/where';

/**
 * The library at `/designs` (D-219): what it lists and how a search, a sort
 * and the filters narrow it. Pure, so every rule is tested on its own; the
 * page gathers the facts (src/library/useLibrary.ts) and draws the result.
 *
 * Everything the person chose is in the address (`?view=starred&q=sale&sort=name`),
 * so Back goes to the list as it was and a link opens it the same way.
 */

export type LibraryView = 'all' | 'starred' | 'shared' | 'bin';
export type LibrarySort = 'edited' | 'created' | 'name';
export type KindFilter = 'any' | 'image' | 'video';
export type ShapeFilter = 'any' | Aspect;
/** Whose: anyone's, the person's own, or shared with the team (by anyone, the person included). */
export type OwnerFilter = 'any' | 'mine' | 'shared';
export type LibraryLayout = 'grid' | 'list';

export type LibraryQuery = {
  readonly view: LibraryView;
  /** The words typed in the search, as typed. */
  readonly q: string;
  readonly sort: LibrarySort;
  readonly kind: KindFilter;
  readonly shape: ShapeFilter;
  readonly owner: OwnerFilter;
  readonly layout: LibraryLayout;
};

export const DEFAULT_QUERY: LibraryQuery = { view: 'all', q: '', sort: 'edited', kind: 'any', shape: 'any', owner: 'any', layout: 'grid' };

/** The longest search kept in the address: far longer than any name (80). */
export const MAX_SEARCH = 100;

const VIEWS: readonly LibraryView[] = ['all', 'starred', 'shared', 'bin'];
const SORTS: readonly LibrarySort[] = ['edited', 'created', 'name'];
const KINDS: readonly KindFilter[] = ['any', 'image', 'video'];
const OWNERS: readonly OwnerFilter[] = ['any', 'mine', 'shared'];
const LAYOUTS: readonly LibraryLayout[] = ['grid', 'list'];
export const SHAPES: readonly Aspect[] = ['9:16', '4:5', '1:1', '16:9', '4:3'];

const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
  value !== null && (allowed as readonly string[]).includes(value) ? value as T : fallback;

/** A shape in the address: `9x16`, which needs no escaping. */
const shapeParam = (aspect: Aspect): string => aspect.replace(':', 'x');

/** The library's choices from the address; anything unknown is the default. */
export function readQuery(search: string): LibraryQuery {
  const params = new URLSearchParams(search);
  const shape = SHAPES.find((aspect) => shapeParam(aspect) === params.get('shape')) ?? 'any';
  return {
    view: pick(params.get('view'), VIEWS, 'all'),
    q: (params.get('q') ?? '').slice(0, MAX_SEARCH),
    sort: pick(params.get('sort'), SORTS, 'edited'),
    kind: pick(params.get('kind'), KINDS, 'any'),
    shape,
    owner: pick(params.get('owner'), OWNERS, 'any'),
    layout: pick(params.get('layout'), LAYOUTS, 'grid'),
  };
}

/** The address's search part for these choices, defaults left out: `?view=starred&q=sale`, or '' for all of them. */
export function writeQuery(query: LibraryQuery): string {
  const params = new URLSearchParams();
  if (query.view !== 'all') params.set('view', query.view);
  if (query.q.trim() !== '') params.set('q', query.q.slice(0, MAX_SEARCH));
  if (query.sort !== 'edited') params.set('sort', query.sort);
  if (query.kind !== 'any') params.set('kind', query.kind);
  if (query.shape !== 'any') params.set('shape', shapeParam(query.shape));
  if (query.owner !== 'any') params.set('owner', query.owner);
  if (query.layout !== 'grid') params.set('layout', query.layout);
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

/** Whether any filter or search narrows the list (the sort and the layout do not). */
export function isNarrowed(query: LibraryQuery): boolean {
  return query.q.trim() !== '' || query.kind !== 'any' || query.shape !== 'any' || query.owner !== 'any';
}

/* ── The designs ───────────────────────────────────────────────────────── */

/** One design in the library: the person's own, or one a teammate shared. */
export type LibraryDesign = {
  /** Unique in the list: the design's id, or `owner.id` for a teammate's. */
  readonly key: string;
  readonly id: string;
  readonly name: string;
  /** When it was last changed. */
  readonly at: number;
  /** When it was started, when known (a design on this device). */
  readonly createdAt: number | null;
  /** Image or video and its shape, when known (a design on this device). */
  readonly mode: ProjectMode | null;
  readonly aspect: Aspect | null;
  /** The person's own design. */
  readonly mine: boolean;
  /** A teammate's design: who shared it. Null for the person's own. */
  readonly ownerName: string | null;
  /** Whose account the design is in: the person's own id (null signed out), or the teammate's. For its folders (D-224). */
  readonly ownerId: string | null;
  /** Shared with the team, by the person or a teammate. */
  readonly shared: boolean;
  readonly starred: boolean;
  /** The person's own: where it is saved. Null for a teammate's. */
  readonly where: WhereSaved | null;
  /** This device's summary (its picture), or null. */
  readonly summary: DesignSummary | null;
  /** The person's own and in the account's list: its star lives there. */
  readonly inAccount: boolean;
  /** The account's current version, when it is in the account. */
  readonly currentVersion: number | null;
  /** A teammate's design this person may only view and comment on. */
  readonly viewOnly: boolean;
  readonly href: string;
};

export type LibraryFacts = {
  /** The person's own designs, merged from this device and the account as Home does (`mergeDesigns`). */
  readonly own: readonly HomeDesign[];
  /** The account's list, or null when not asked or not answered. */
  readonly account: readonly CloudProjectSummary[] | null;
  /** The ids of the person's own designs shared with the team. */
  readonly sharedIds: ReadonlySet<string>;
  /** The team's shared designs (null: not on a team, or not answered). */
  readonly team: readonly TeamDesignSummary[] | null;
  /** The person's account id, to tell their own team designs from teammates'. */
  readonly me: string | null;
  /** A viewer on the team: teammates' designs open to view and comment. */
  readonly viewer: boolean;
  /** Every design on this device by id, team copies included, for pictures, kinds and shapes. */
  readonly deviceById: ReadonlyMap<string, DesignSummary>;
  /** Stars kept on this device, by design id. */
  readonly deviceStars: ReadonlyMap<string, number>;
  /** Stars changed here and not yet answered by the account, by design id. */
  readonly pendingStars: ReadonlyMap<string, boolean>;
};

/**
 * The library's designs. A star is the account's for a design in the
 * account's list, and this device's otherwise (signed out, or not sent yet);
 * a change just made here shows at once, before the account answers.
 */
export function buildLibrary(facts: LibraryFacts): LibraryDesign[] {
  const listed = new Map((facts.account ?? []).map((entry) => [entry.id, entry]));
  const own: LibraryDesign[] = facts.own.map((design) => {
    const cloud = listed.get(design.id);
    const pending = facts.pendingStars.get(design.id);
    const starred = pending ?? (cloud !== undefined
      ? (cloud.starredAt ?? null) !== null || facts.deviceStars.has(design.id)
      : facts.deviceStars.has(design.id));
    return {
      key: design.id,
      id: design.id,
      name: design.name,
      at: design.at,
      createdAt: design.summary?.createdAt ?? null,
      // This device's kind and shape first, else the account's (D-221).
      mode: design.summary?.mode ?? design.account?.mode ?? null,
      aspect: design.summary?.aspect ?? design.account?.aspect ?? null,
      mine: true,
      ownerName: null,
      ownerId: facts.me,
      shared: facts.sharedIds.has(design.id),
      starred,
      where: design.where,
      summary: design.summary,
      inAccount: cloud !== undefined,
      currentVersion: cloud?.currentVersion ?? null,
      viewOnly: false,
      href: designHref(design.id),
    };
  });
  const theirs: LibraryDesign[] = (facts.team ?? [])
    .filter((design) => design.ownerId !== facts.me)
    .map((design) => {
      const summary = facts.deviceById.get(design.projectId) ?? null;
      return {
        key: `${design.ownerId}.${design.projectId}`,
        id: design.projectId,
        name: design.name,
        at: design.updatedAt,
        createdAt: null,
        mode: summary?.mode ?? design.mode ?? null,
        aspect: summary?.aspect ?? design.aspect ?? null,
        mine: false,
        ownerName: design.ownerName,
        ownerId: design.ownerId,
        shared: true,
        starred: false,
        where: null,
        summary,
        inAccount: false,
        currentVersion: design.currentVersion,
        viewOnly: facts.viewer,
        href: teamDesignHref(design.ownerId, design.projectId),
      };
    });
  return [...own, ...theirs];
}

/* ── Search, filters and sort ──────────────────────────────────────────── */

/** Lower case, without accents, spaces squeezed: "Café  Opening" and "cafe opening" match. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** The words of a search; every one must be found. */
export function searchTerms(q: string): string[] {
  const folded = fold(q);
  return folded === '' ? [] : folded.split(' ');
}

/** Whether a design matches every word, in its name or in who shared it. */
export function matchesSearch(design: LibraryDesign, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const haystack = fold(`${design.name} ${design.ownerName ?? ''}`);
  return terms.every((term) => haystack.includes(term));
}

/** Whether a design belongs in the view: all of them, the starred, or the team's. The Bin is drawn by its own view. */
export function inView(design: LibraryDesign, view: LibraryView): boolean {
  if (view === 'starred') return design.starred;
  if (view === 'shared') return design.shared;
  return view === 'all';
}

/** Whether a design passes the filters. A filter on kind or shape leaves out designs whose kind or shape is not known here. */
export function passesFilters(design: LibraryDesign, query: Pick<LibraryQuery, 'kind' | 'shape' | 'owner'>): boolean {
  if (query.owner === 'mine' && !design.mine) return false;
  if (query.owner === 'shared' && !design.shared) return false;
  if (query.kind === 'image' && design.mode !== 'showcase') return false;
  if (query.kind === 'video' && design.mode !== 'motionAd') return false;
  if (query.shape !== 'any' && design.aspect !== query.shape) return false;
  return true;
}

const byName = (a: LibraryDesign, b: LibraryDesign): number =>
  a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base', numeric: true }) || a.key.localeCompare(b.key);

/** In the chosen order: newest edit first, newest start first (unknown starts by their edit), or A to Z. */
export function sortDesigns(designs: readonly LibraryDesign[], sort: LibrarySort): LibraryDesign[] {
  const list = [...designs];
  if (sort === 'name') return list.sort(byName);
  if (sort === 'created') return list.sort((a, b) => (b.createdAt ?? b.at) - (a.createdAt ?? a.at) || byName(a, b));
  return list.sort((a, b) => b.at - a.at || byName(a, b));
}

/** The view, the filters and the search together, in the chosen order. */
export function applyQuery(designs: readonly LibraryDesign[], query: LibraryQuery): LibraryDesign[] {
  const terms = searchTerms(query.q);
  return sortDesigns(designs.filter((design) => inView(design, query.view) && passesFilters(design, query) && matchesSearch(design, terms)), query.sort);
}

/** How many designs each view holds, for the names beside them. */
export function viewCounts(designs: readonly LibraryDesign[]): Readonly<Record<'all' | 'starred' | 'shared', number>> {
  let starred = 0;
  let shared = 0;
  for (const design of designs) {
    if (design.starred) starred += 1;
    if (design.shared) shared += 1;
  }
  return { all: designs.length, starred, shared };
}

/* ── Carrying a device's stars into the account ────────────────────────── */

/**
 * On signing in (D-219): the device's stars for designs now in the account
 * are sent there, then forgotten here; a design already starred there only
 * forgets its device star. Stars for designs not in the account yet stay on
 * the device until they arrive.
 */
export function planCarry(deviceStars: ReadonlyMap<string, number>, account: readonly CloudProjectSummary[]): { readonly send: string[]; readonly drop: string[] } {
  const listed = new Map(account.map((entry) => [entry.id, entry]));
  const send: string[] = [];
  const drop: string[] = [];
  for (const id of deviceStars.keys()) {
    const cloud = listed.get(id);
    if (cloud === undefined) continue;
    if ((cloud.starredAt ?? null) !== null) drop.push(id);
    else send.push(id);
  }
  return { send, drop };
}
