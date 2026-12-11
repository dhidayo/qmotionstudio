/**
 * Team roles (D-201): who may do what on a team, in one table that the
 * studio and the server both read, so the page never offers what the server
 * would refuse, and the server never trusts the page.
 *
 * Every seat is a full Pro licence, whatever the role. Roles are about
 * running the team and the team's shared designs (D-202).
 *
 *   owner   pays; everything. The only one who can make or unmake admins,
 *           claim and lock the company domain, and see billing and renewal.
 *           Exactly one: the account whose own plan is Team.
 *   admin   invites (as editor or viewer), withdraws invitations, removes
 *           editors and viewers and moves people between those two roles.
 *           Cannot touch the owner or another admin.
 *   editor  the default for a new invitation. Shares their designs with
 *           the team, edits team designs, and comments on them.
 *   viewer  opens team designs and comments on them, but cannot change or
 *           share them; their own work is theirs as on any Pro licence.
 *
 * Pure and free of `import.meta.env`, like src/entitlements/plan.ts.
 */

export const TEAM_ROLES = ['owner', 'admin', 'editor', 'viewer'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

/** The roles a member (anyone but the owner) can hold. */
export const MEMBER_ROLES = ['admin', 'editor', 'viewer'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

/** What a new invitation is, unless the inviter chooses otherwise. */
export const DEFAULT_MEMBER_ROLE: MemberRole = 'editor';

export const ROLE_LABELS: Readonly<Record<TeamRole, string>> = {
  owner: 'Owner',
  admin: 'Admin',
  editor: 'Editor',
  viewer: 'Viewer',
};

/** One line each, in plain words, for the role picker and the member's own page. */
export const ROLE_DESCRIPTIONS: Readonly<Record<TeamRole, string>> = {
  owner: 'Pays for the team. Can do everything, including making admins, the company domain and billing.',
  admin: 'Invites people, withdraws invitations, and removes or changes editors and viewers. Edits the team’s designs, and can stop sharing any of them.',
  editor: 'Full licence. Shares their designs with the team, changes the team’s designs, and comments on them.',
  viewer: 'Full licence for their own work. Opens the team’s designs and comments on them, but cannot change or share them.',
};

export const TEAM_ACTIONS = [
  'invite',
  'revoke-invite',
  'remove-member',
  'change-role',
  'manage-domain',
  'see-billing',
  'leave',
  // The team's shared designs (D-202).
  'edit-team-designs',
  'view-team-designs',
  'comment',
] as const;
export type TeamAction = (typeof TEAM_ACTIONS)[number];

const TABLE: Readonly<Record<TeamRole, ReadonlySet<TeamAction>>> = {
  owner: new Set<TeamAction>([
    'invite', 'revoke-invite', 'remove-member', 'change-role', 'manage-domain', 'see-billing',
    'edit-team-designs', 'view-team-designs', 'comment',
  ]),
  admin: new Set<TeamAction>([
    'invite', 'revoke-invite', 'remove-member', 'change-role', 'leave',
    'edit-team-designs', 'view-team-designs', 'comment',
  ]),
  editor: new Set<TeamAction>(['leave', 'edit-team-designs', 'view-team-designs', 'comment']),
  viewer: new Set<TeamAction>(['leave', 'view-team-designs', 'comment']),
};

/**
 * Whether `role` may do `action` at all. The owner cannot leave their own
 * team (ownership transfer is not offered). Acting on a particular person
 * needs `canManage` as well, and giving a role needs `canAssign`.
 */
export function can(role: TeamRole, action: TeamAction): boolean {
  return TABLE[role].has(action);
}

/** Whether `actor` may remove `target`, or change their role. */
export function canManage(actor: TeamRole, target: TeamRole): boolean {
  if (target === 'owner') return false;
  if (actor === 'owner') return true;
  return actor === 'admin' && (target === 'editor' || target === 'viewer');
}

/** The roles `actor` may give, by invitation or by a change of role. */
export function assignableRoles(actor: TeamRole): readonly MemberRole[] {
  if (actor === 'owner') return MEMBER_ROLES;
  if (actor === 'admin') return ['editor', 'viewer'];
  return [];
}

export function canAssign(actor: TeamRole, role: MemberRole): boolean {
  return assignableRoles(actor).includes(role);
}

/** Whether `actor` may move `target` from the role they have to `to`. */
export function canChangeRole(actor: TeamRole, target: TeamRole, to: MemberRole): boolean {
  return can(actor, 'change-role') && canManage(actor, target) && canAssign(actor, to);
}

/** A member's role as stored or sent; anything unknown is null, never a role by accident. */
export function parseMemberRole(value: unknown): MemberRole | null {
  return typeof value === 'string' && (MEMBER_ROLES as readonly string[]).includes(value) ? (value as MemberRole) : null;
}

/** A stored member's role; an unreadable one is the least a member can be. */
export function storedMemberRole(value: unknown): MemberRole {
  return parseMemberRole(value) ?? 'viewer';
}
