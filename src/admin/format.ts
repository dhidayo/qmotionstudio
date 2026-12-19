import { BASE_CURRENCY, formatMoney } from '@/plans/currency';

/** Plain words and numbers for the admin console (D-189), in British English. */

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const dayTime = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function formatDay(ms: number | null | undefined, none = '—'): string {
  return ms === null || ms === undefined ? none : day.format(ms);
}

export function formatDayTime(ms: number | null | undefined, none = '—'): string {
  return ms === null || ms === undefined ? none : dayTime.format(ms);
}

/** "$1,912.77" from US cents. */
export function usd(cents: number): string {
  return formatMoney(cents / 100, BASE_CURRENCY);
}

export function count(n: number): string {
  return new Intl.NumberFormat('en-GB').format(n);
}

/** A date for an `<input type="date">`, in UTC. */
export function dateInput(ms: number | null): string {
  return ms === null ? '' : new Date(ms).toISOString().slice(0, 10);
}

export const PLAN_NAMES = { free: 'Free', pro: 'Pro', team: 'Team' } as const;

/** What an audit action means, in words. Unknown actions are shown as they are. */
const ACTIONS: Readonly<Record<string, string>> = {
  'role.granted': 'Admin role given at sign-in',
  'role.removed': 'Admin role taken away at sign-in',
  'account.deleted': 'Deleted their own account',
  'admin.user.viewed': 'Looked at an account',
  'admin.user.plan-changed': 'Changed a plan',
  'admin.user.suspended': 'Suspended an account',
  'admin.user.reinstated': 'Reinstated an account',
  'admin.user.signed-out': 'Signed an account out everywhere',
  'admin.user.deleted': 'Deleted an account',
  'admin.trial.extended': 'Extended a trial',
  'admin.trial.ended': 'Ended a trial',
  'pricing.changed': 'Changed prices',
  'pricing.reset': 'Reset prices to the defaults',
  'pricing.calculator-rates-changed': 'Changed the calculator’s rates',
  'rates.refreshed': 'Refreshed exchange rates',
  'quote.saved': 'Saved a custom quote',
  'order.placed': 'Placed an order',
  'admin.order.viewed': 'Looked at an order',
  'admin.order.paid': 'Marked an order as paid',
  'admin.order.cancelled': 'Cancelled an order',
  'admin.order.refunded': 'Refunded an order',
  'team.invited': 'Invited someone to a team',
  'team.invite-withdrawn': 'Withdrew a team invitation',
  'team.joined': 'Joined a team',
  'team.member-removed': 'Removed someone from a team',
  'team.role-changed': 'Changed a team member’s role',
  'team.left': 'Left a team',
  'team.domain-claimed': 'Claimed a company domain for a team',
  'team.domain-verified': 'Verified a team’s company domain',
  'team.domain-removed': 'Removed a team’s company domain',
  'team.domain-locked': 'Kept domain members on a team',
  'team.domain-unlocked': 'Let domain members leave a team',
  'team.message.moderated': 'Deleted a team chat message',
  'team.group.created': 'Made a team group',
  'team.group.renamed': 'Renamed a team group',
  'team.group.members-changed': 'Changed a team group’s people',
  'team.group.self-added': 'Added themselves to a team group',
  'team.group.archived': 'Deleted a team group',
  'admin.list-users': 'Listed accounts (Better Auth)',
  'admin.get-user': 'Read an account (Better Auth)',
  'admin.list-user-sessions': 'Listed sessions (Better Auth)',
};

export function actionName(action: string): string {
  return ACTIONS[action] ?? action;
}

/** The groups the log's filter offers: each a start of the action's name. */
export const ACTION_GROUPS: readonly { readonly value: string; readonly label: string }[] = [
  { value: '', label: 'Everything' },
  { value: 'admin.user', label: 'Accounts' },
  { value: 'admin.trial', label: 'Trials' },
  { value: 'pricing', label: 'Prices and calculator rates' },
  { value: 'rates', label: 'Exchange rates' },
  { value: 'quote', label: 'Quotes' },
  { value: 'order', label: 'Orders placed' },
  { value: 'admin.order', label: 'Orders handled' },
  { value: 'team', label: 'Teams' },
  { value: 'role', label: 'Admin role' },
  { value: 'account', label: 'Accounts deleted by their owner' },
];

type Fact = string | number | boolean | null;

/** "plan: free" for one fact of an audit entry. */
export function fact(value: Fact | undefined): string {
  if (value === null || value === undefined) return 'none';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
}

/** Before and after, side by side, for the keys either has. */
export function changes(before: Readonly<Record<string, Fact>> | null, after: Readonly<Record<string, Fact>> | null): { readonly key: string; readonly before: string; readonly after: string }[] {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  return keys.map((key) => ({ key, before: before === null ? '' : fact(before[key]), after: after === null ? '' : fact(after[key]) }));
}
