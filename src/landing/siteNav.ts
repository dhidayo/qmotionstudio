import { planPlace } from '@/account/planPlace';
import type { Plan } from '@/entitlements/plan';
import type { TeamRole } from '@/orders/teamRoles';
import { unreadWords } from '@/messages/rules';

/**
 * What the site's bar offers (D-208), in one place for the wide bar and the
 * phone's menu, so the two cannot drift apart. Pure and free of the DOM.
 *
 * Signed out, the bar is the shop window: Templates, How it works and
 * Pricing. Signed in, it is the way into the app: the Studio, the Team for
 * someone on a team, and the plan. Someone on Free may still want the plans,
 * so they keep one link to them, "Upgrade"; someone who pays sees their plan
 * instead, linked to where it is managed or explained (src/account/planPlace.ts).
 * Messages are not a link here: they are the inbox button beside the
 * profile, with the unread count, so they are never offered twice.
 */

export type SitePage = 'home' | 'pricing' | 'order' | 'team' | 'account' | 'inbox';

export type NavViewer =
  | { readonly status: 'signed-out' }
  /** Signed in in this browser before, and the account is on its way: nothing yet, so nothing flickers. */
  | { readonly status: 'pending' }
  | {
    readonly status: 'signed-in';
    /** The plan in force now (`effectivePlan`). */
    readonly plan: Plan;
    /** The team role, null while it is on its way or for someone on no team. */
    readonly teamRole: TeamRole | null;
  };

export type SiteNavItem = {
  readonly id: 'templates' | 'how' | 'pricing' | 'studio' | 'team' | 'plan' | 'upgrade';
  readonly label: string;
  readonly href: string;
  /** Goes to a place on the home page from another page: remember the home page was wanted (src/account/home.ts). */
  readonly toHome?: boolean;
  /** The page this link names is the one open. */
  readonly current?: boolean;
  /** Drawn as the plan's badge, not a plain link. */
  readonly badge?: boolean;
  /** Words for a screen reader in place of the label, when the label alone says too little. */
  readonly spoken?: string;
};

const PLAN_LABELS: Readonly<Record<Plan, string>> = { free: 'Free', pro: 'Pro', team: 'Team' };

/** Someone on a team: its plan is Team. A member's own account carries the team's plan (D-189). */
export function isOnTeam(viewer: NavViewer): boolean {
  return viewer.status === 'signed-in' && viewer.plan === 'team';
}

/** The bar's items for this viewer on this page, in order. */
export function siteNavItems(viewer: NavViewer, page: SitePage): SiteNavItem[] {
  if (viewer.status === 'pending') return [];
  if (viewer.status === 'signed-out') {
    const home = page === 'home' ? '' : '/';
    const toHome = home !== '';
    return [
      { id: 'templates', label: 'Templates', href: `${home}#designs`, toHome },
      { id: 'how', label: 'How it works', href: `${home}#how`, toHome },
      { id: 'pricing', label: 'Pricing', href: '/pricing', current: page === 'pricing' },
    ];
  }
  const items: SiteNavItem[] = [{ id: 'studio', label: 'Studio', href: '/studio' }];
  if (viewer.plan === 'team') items.push({ id: 'team', label: 'Team', href: '/team', current: page === 'team' });
  if (viewer.plan === 'free') {
    items.push({ id: 'upgrade', label: 'Upgrade', href: '/pricing', current: page === 'pricing' });
    return items;
  }
  const href = planPlace(viewer.plan, viewer.teamRole);
  // A member's plan is managed by the team's owner: its place is the team page, already in the bar.
  if (!items.some((item) => item.href === href)) {
    const label = PLAN_LABELS[viewer.plan];
    items.push({ id: 'plan', label, href, badge: true, spoken: `Your plan: ${label}`, current: page === 'pricing' && href === '/pricing' });
  }
  return items;
}

/** The inbox button's name: "Messages, 3 unread", "Messages, none unread". */
export function inboxLabel(count: number): string {
  return `Messages, ${count === 0 ? 'none unread' : unreadWords(count)}`;
}
