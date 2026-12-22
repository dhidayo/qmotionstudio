import type { Plan } from '@/entitlements/plan';

/**
 * The app shell's places (D-229), in one place for the sidebar, the rail and
 * the phone's tab bar, so they cannot drift apart. Pure and free of the DOM.
 *
 * Signed in: Home, Designs, Inbox, and Team for someone on a team or
 * "Create a team" for everyone else. Signed out: Home and Designs, which list
 * this device's designs. While the account is on its way, Home and Designs
 * only, so nothing appears and then goes.
 */

/** The signed-in site pages drawn inside the shell. `designs` is the library (D-219), which joins it on merge. */
export type ShellPage = 'home' | 'designs' | 'inbox' | 'account' | 'team' | 'admin';

export type ShellViewer =
  | { readonly status: 'signed-out' }
  | { readonly status: 'pending' }
  | { readonly status: 'signed-in'; readonly plan: Plan; readonly onTeam: boolean };

export type ShellNavId = 'home' | 'designs' | 'inbox' | 'team' | 'create-team';

export type ShellNavItem = {
  readonly id: ShellNavId;
  /** The sidebar's label. */
  readonly label: string;
  /** The rail's and the tab bar's label: one short word. */
  readonly short: string;
  readonly href: string;
  readonly current: boolean;
};

export function shellNavItems(viewer: ShellViewer, page: ShellPage): ShellNavItem[] {
  const items: ShellNavItem[] = [
    { id: 'home', label: 'Home', short: 'Home', href: '/home', current: page === 'home' },
    { id: 'designs', label: 'Designs', short: 'Designs', href: '/designs', current: page === 'designs' },
  ];
  if (viewer.status !== 'signed-in') return items;
  items.push({ id: 'inbox', label: 'Inbox', short: 'Inbox', href: '/inbox', current: page === 'inbox' });
  items.push(viewer.onTeam
    ? { id: 'team', label: 'Team', short: 'Team', href: '/team', current: page === 'team' }
    : { id: 'create-team', label: 'Create a team', short: 'Team', href: '/pricing#team', current: false });
  return items;
}

/** "Upgrade" in the sidebar's foot: for someone on Free (a trial counts as Free here, as in the site's bar, D-208). */
export function showsUpgrade(viewer: ShellViewer): boolean {
  return viewer.status === 'signed-in' && viewer.plan === 'free';
}

/** Where "Plan and billing" goes: the team's plan for whoever may see its billing, the plans for everyone else. */
export function planHref(onTeam: boolean, seesBilling: boolean): string {
  return onTeam && seesBilling ? '/team/plan' : '/pricing';
}

/* ── The sidebar folded to a rail, remembered on this device ─────────── */

export const RAIL_KEY = 'ms.shellRail';

export function readRail(): boolean {
  try {
    return localStorage.getItem(RAIL_KEY) === '1';
  } catch {
    // Storage refused: the sidebar opens full width, which is the default.
    return false;
  }
}

export function writeRail(rail: boolean): void {
  try {
    if (rail) localStorage.setItem(RAIL_KEY, '1');
    else localStorage.removeItem(RAIL_KEY);
  } catch {
    // Storage refused: the choice lasts for this visit.
  }
}

/* ── The storage meter ─────────────────────────────────────────────────── */

/**
 * Bytes as people read them, in decimal units as the plans and the account's
 * Storage panel count them (1 GB is 1,000,000,000 bytes), to one decimal
 * place: "312.0 MB", "1.4 GB".
 */
export function storageBytes(n: number): string {
  if (n < 1_000_000) return `${String(Math.max(1, Math.round(n / 1_000)))} KB`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(1)} MB`;
  return `${(n / 1_000_000_000).toFixed(1)} GB`;
}

/** A plan's allowance, in the round figure the plans name: "1 GB", "50 GB". */
export function storageAllowance(n: number): string {
  const gb = n / 1_000_000_000;
  return gb >= 1 ? `${String(Math.round(gb * 10) / 10)} GB` : `${String(Math.round(n / 1_000_000))} MB`;
}

/** How full, from 0 to 100, for the meter's bar. */
export function storagePercent(used: number, limit: number): number {
  if (limit <= 0) return 100;
  return Math.min(100, Math.max(0, Math.round((used / limit) * 100)));
}
