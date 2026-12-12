import { can, type TeamRole } from '@/orders/teamRoles';

/**
 * Where the account menu's Plan row goes (D-205): what you see, you can
 * click. The owner and admins of a team manage its plan and seats; anyone
 * else on a team sees the team; everyone else sees the plans.
 *
 * `role` is null while the team's answer is on its way: the team page,
 * which every member may open, until it is known.
 */
export function planPlace(plan: string, role: TeamRole | null): string {
  if (plan !== 'team') return '/pricing';
  return role !== null && can(role, 'invite') ? '/team/plan' : '/team';
}

/** Where the menu's "Stored in your account" row explains storage: the plans' allowances on the pricing page. */
export const STORAGE_PLACE = '/pricing#storage';
