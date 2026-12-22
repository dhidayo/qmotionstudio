import type { Plan } from '@/entitlements/plan';
import { unreadWords } from '@/messages/rules';

/**
 * What the site's bar offers (D-208), in one place for the wide bar and the
 * phone's menu, so the two cannot drift apart. Pure and free of the DOM.
 *
 * Signed out, the bar is the shop window: Templates, How it works and
 * Pricing. Signed in, it carries actions only (D-208, revised): Open Studio,
 * the inbox button for someone on a team, and the profile, whose menu holds
 * every place the person can go. The one link left is "Upgrade" for someone
 * on Free (a trial included), who may still want the plans. The Inbox is not
 * a link here: it is the inbox button beside the profile, with the unread
 * count, so it is never offered twice.
 */

/**
 * `home` is the landing page at `/`; `portal` is Home at `/home` (D-213);
 * `designs` is the library at `/designs` (D-219). `legal` is any of the legal
 * pages, `help` Help and `notfound` "Page not found" (D-231).
 */
export type SitePage = 'home' | 'portal' | 'designs' | 'pricing' | 'order' | 'team' | 'account' | 'inbox' | 'legal' | 'help' | 'notfound';

export type NavViewer =
  | { readonly status: 'signed-out' }
  /** Signed in in this browser before, and the account is on its way: nothing yet, so nothing flickers. */
  | { readonly status: 'pending' }
  | {
    readonly status: 'signed-in';
    /** The plan in force now (`effectivePlan`). */
    readonly plan: Plan;
  };

export type SiteNavItem = {
  readonly id: 'templates' | 'how' | 'pricing' | 'upgrade' | 'designs';
  readonly label: string;
  readonly href: string;
  /** Goes to a place on the home page from another page: remember the home page was wanted (src/account/home.ts). */
  readonly toHome?: boolean;
  /** The page this link names is the one open. */
  readonly current?: boolean;
};

/** Someone on a team: its plan is Team. A member's own account carries the team's plan (D-189). */
export function isOnTeam(viewer: NavViewer): boolean {
  return viewer.status === 'signed-in' && viewer.plan === 'team';
}

/**
 * The bar's items for this viewer on this page, in order. Signed out, a
 * browser that keeps designs on this device also gets "Designs", to Home
 * (D-213 decision 3), so work saved only here is one press away.
 */
export function siteNavItems(viewer: NavViewer, page: SitePage, device: { readonly hasDesigns: boolean } = { hasDesigns: false }): SiteNavItem[] {
  if (viewer.status === 'pending') return [];
  if (viewer.status === 'signed-out') {
    const home = page === 'home' ? '' : '/';
    const toHome = home !== '';
    const items: SiteNavItem[] = [
      { id: 'templates', label: 'Templates', href: `${home}#designs`, toHome },
      { id: 'how', label: 'How it works', href: `${home}#how`, toHome },
      { id: 'pricing', label: 'Pricing', href: '/pricing', current: page === 'pricing' },
    ];
    // "Designs", one name for the place everywhere (D-231).
    if (device.hasDesigns || page === 'portal') items.push({ id: 'designs', label: 'Designs', href: '/home', current: page === 'portal' });
    return items;
  }
  // Signed in, no links but one: the profile's menu already holds every place (D-208, revised).
  return viewer.plan === 'free' ? [{ id: 'upgrade', label: 'Upgrade', href: '/pricing', current: page === 'pricing' }] : [];
}

/** The inbox button's name: "Inbox, 3 unread", "Inbox, none unread" (D-231: Inbox, never Messages). */
export function inboxLabel(count: number): string {
  return `Inbox, ${count === 0 ? 'none unread' : unreadWords(count)}`;
}
