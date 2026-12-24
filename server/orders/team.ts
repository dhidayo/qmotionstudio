import { effectivePlan, parsePlan, type Plan } from '../../src/entitlements/plan';
import { INVITE_VALID_DAYS } from '../../src/orders/order';
import { lockedMessage } from '../../src/orders/teamDomain';
import {
  DEFAULT_MEMBER_ROLE, can, canAssign, canChangeRole, canManage, storedMemberRole,
  type MemberRole, type TeamRole,
} from '../../src/orders/teamRoles';
import { DAY_MS } from '../../src/plans/trial';
import { avatarSource } from '../../src/account/profileRules';
import { setPlan, toMs } from '../adminData';
import type { D1Database } from '../env';
import { domainOf, lockHolds, type TeamDomainState } from './teamDomain';

/**
 * Team seats (D-190) and their administration (D-201). One team an account,
 * named by its owner; the owner pays.
 *
 * A member's own `plan`, `planEndsAt` and `planSeats` are set to the
 * owner's with D-189's `setPlan`, so the session, the entitlements and the
 * admin console read a member's plan exactly as an owner's, and it ends on
 * the same day without any job running. `syncTeam` puts them right whenever
 * the owner's plan changes (paid, refunded, changed by an admin).
 *
 * D-201 adds roles (src/orders/teamRoles.ts: owner, admin, editor, viewer),
 * checked here with the shared `can()` on every change, whoever asks; a
 * joiner's own paid plan, kept on the membership and given back on leaving
 * if it has not ended; leaving; and the company domain lock
 * (./teamDomain.ts).
 *
 * Seats count the owner, the members and the invitations still open.
 */

export type TeamMember = {
  readonly userId: string;
  readonly email: string;
  readonly name: string;
  readonly joinedAt: number;
  readonly role: MemberRole;
  /** Kept on the team by the company domain lock: cannot leave. */
  readonly locked: boolean;
  /** Their picture's address (D-204), or null for the default avatar. */
  readonly image: string | null;
};
export type TeamInvite = { readonly id: string; readonly email: string; readonly createdAt: number; readonly expiresAt: number; readonly role: MemberRole };

export type Team = {
  readonly ownerId: string;
  readonly ownerEmail: string;
  readonly ownerName: string;
  /** The owner's picture's address (D-204), or null. */
  readonly ownerImage: string | null;
  /** The team plan is in force now. */
  readonly active: boolean;
  readonly seats: number;
  readonly endsAt: number | null;
  readonly members: readonly TeamMember[];
  readonly invites: readonly TeamInvite[];
  /** The owner, the members and the open invitations. */
  readonly used: number;
  /** The company domain claimed, proved and locked, or null (D-201). */
  readonly domain: TeamDomainState | null;
};

/**
 * Who someone is on a team (D-201), for every check that needs it: the
 * team's owner (the account that pays), their role, whether the team plan is
 * in force now and when it ends. Null for someone on no team.
 *
 * The shared team designs (the next package) build on this; keep its name
 * and shape.
 */
export type TeamContext = {
  readonly ownerId: string;
  readonly role: TeamRole;
  readonly active: boolean;
  readonly endsAt: number | null;
};

/** The plan a member goes back to on leaving: their own if it is still in date, else Free. */
export type ReturnPlan = { readonly plan: Plan; readonly seats: number | null; readonly endsAt: number | null };

export type Membership = {
  readonly ownerId: string;
  readonly ownerEmail: string;
  readonly ownerName: string;
  readonly joinedAt: number;
  readonly role: MemberRole;
  /** The team plan is in force now. */
  readonly active: boolean;
  readonly endsAt: number | null;
  /** The company domain that keeps this member on the team, or null when they may leave. */
  readonly lockedBy: string | null;
  /** What leaving now gives back. */
  readonly returnsTo: ReturnPlan;
};

type UserRow = { id: string; email: string; name: string; image: string | null; plan: string | null; planEndsAt: string | number | null; planSeats: number | null };

async function userRow(db: D1Database, id: string): Promise<UserRow | null> {
  return db.prepare('SELECT id, email, name, image, plan, planEndsAt, planSeats FROM "user" WHERE id = ?').bind(id).first<UserRow>();
}

type MemberRow = {
  user_id: string; owner_id: string; joined_at: number; role: string | null;
  own_plan: string | null; own_plan_seats: number | null; own_plan_ends_at: number | null;
};

async function memberRow(db: D1Database, userId: string): Promise<MemberRow | null> {
  return db.prepare('SELECT user_id, owner_id, joined_at, role, own_plan, own_plan_seats, own_plan_ends_at FROM team_member WHERE user_id = ?')
    .bind(userId).first<MemberRow>();
}

/** A kept plan given back if it is still in force at `now`; Free otherwise. */
export function returnPlan(row: Pick<MemberRow, 'own_plan' | 'own_plan_seats' | 'own_plan_ends_at'>, now: number): ReturnPlan {
  const plan = effectivePlan(row.own_plan, row.own_plan_ends_at, now);
  if (plan === 'free') return { plan: 'free', seats: null, endsAt: null };
  return { plan, seats: plan === 'team' ? row.own_plan_seats : null, endsAt: row.own_plan_ends_at };
}

const isActive = (owner: UserRow | null, now: number): boolean => owner !== null && effectivePlan(owner.plan, owner.planEndsAt, now) === 'team';

export async function membershipOf(db: D1Database, userId: string, now: number = Date.now()): Promise<Membership | null> {
  const row = await memberRow(db, userId);
  if (row === null) return null;
  const [owner, me, domain] = await Promise.all([userRow(db, row.owner_id), userRow(db, userId), domainOf(db, row.owner_id)]);
  const active = isActive(owner, now);
  return {
    ownerId: row.owner_id,
    ownerEmail: owner?.email ?? '',
    ownerName: owner?.name ?? '',
    joinedAt: row.joined_at,
    role: storedMemberRole(row.role),
    active,
    endsAt: owner === null ? null : toMs(owner.planEndsAt),
    lockedBy: me !== null && lockHolds(domain, active, me.email) ? domain?.domain ?? null : null,
    returnsTo: returnPlan(row, now),
  };
}

/** See `TeamContext`. Members first: someone on a team is never also an owner of one. */
export async function teamContextOf(db: D1Database, userId: string, now: number): Promise<TeamContext | null> {
  const member = await memberRow(db, userId);
  if (member !== null) {
    const owner = await userRow(db, member.owner_id);
    return { ownerId: member.owner_id, role: storedMemberRole(member.role), active: isActive(owner, now), endsAt: owner === null ? null : toMs(owner.planEndsAt) };
  }
  const me = await userRow(db, userId);
  if (me === null || parsePlan(me.plan) !== 'team') return null;
  return { ownerId: userId, role: 'owner', active: isActive(me, now), endsAt: toMs(me.planEndsAt) };
}

/**
 * The team this account owns: anyone whose own plan is Team (not given by
 * another team) owns one, even before inviting anybody. Null otherwise.
 */
export async function teamOf(db: D1Database, ownerId: string, now: number): Promise<Team | null> {
  const owner = await userRow(db, ownerId);
  if (owner === null || parsePlan(owner.plan) !== 'team') return null;
  if (await memberRow(db, ownerId) !== null) return null;
  const [members, invites, domain] = await Promise.all([
    db.prepare('SELECT m.user_id, m.joined_at, m.role, u.email, u.name, u.image FROM team_member m JOIN "user" u ON u.id = m.user_id WHERE m.owner_id = ? ORDER BY m.joined_at')
      .bind(ownerId).all<{ user_id: string; joined_at: number; role: string | null; email: string; name: string; image: string | null }>(),
    db.prepare('SELECT id, email, role, created_at, expires_at FROM team_invite WHERE owner_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at')
      .bind(ownerId, now).all<{ id: string; email: string; role: string | null; created_at: number; expires_at: number }>(),
    domainOf(db, ownerId),
  ]);
  const seats = owner.planSeats ?? 0;
  const active = isActive(owner, now);
  return {
    ownerId,
    ownerEmail: owner.email,
    ownerName: owner.name,
    ownerImage: avatarSource(owner.image),
    active,
    seats,
    endsAt: toMs(owner.planEndsAt),
    members: members.results.map((m) => ({
      userId: m.user_id, email: m.email, name: m.name, joinedAt: m.joined_at, role: storedMemberRole(m.role), locked: lockHolds(domain, active, m.email),
      image: avatarSource(m.image),
    })),
    invites: invites.results.map((i) => ({ id: i.id, email: i.email, createdAt: i.created_at, expiresAt: i.expires_at, role: storedMemberRole(i.role) })),
    used: 1 + members.results.length + invites.results.length,
    domain,
  };
}

/**
 * Gives every member the owner's plan as it is stored now (D-189's
 * `setPlan`): Team with the owner's seats and end date while the owner's
 * plan is Team, Free otherwise. Returns how many members were set.
 */
export async function syncTeam(db: D1Database, ownerId: string, now: number): Promise<number> {
  const owner = await userRow(db, ownerId);
  const isTeam = owner !== null && parsePlan(owner.plan) === 'team';
  const endsAt = owner === null ? null : toMs(owner.planEndsAt);
  const plan = isTeam ? { plan: 'team' as const, seats: owner.planSeats, endsAt } : { plan: 'free' as const, seats: null, endsAt: null };
  // Every member in one statement, the same change setPlan makes to one person.
  const set = await db.prepare('UPDATE "user" SET plan = ?, planEndsAt = ?, planSeats = ?, updatedAt = ? WHERE id IN (SELECT user_id FROM team_member WHERE owner_id = ?)')
    .bind(plan.plan, plan.endsAt === null ? null : new Date(plan.endsAt).toISOString(), plan.seats, new Date(now).toISOString(), ownerId).run();
  return set.meta.changes;
}

/**
 * Takes the account out of the team it is in. It goes back to the plan it
 * had of its own when it joined, if that is still in date, or else to Free;
 * `keepPlan` leaves the plan alone (a plan of its own was just set).
 * Returns the plan it went back to, or null when it was in no team.
 */
export async function leaveTeam(db: D1Database, userId: string, now: number, options: { readonly keepPlan?: boolean } = {}): Promise<ReturnPlan | null> {
  const row = await memberRow(db, userId);
  if (row === null) return null;
  const result = await db.prepare('DELETE FROM team_member WHERE user_id = ?').bind(userId).run();
  if (result.meta.changes !== 1) return null;
  // The designs they shared stop being team designs (D-202); they keep them in their own space.
  // Designs others shared are out of reach at once: every check asks who is on the team now.
  await db.prepare('DELETE FROM team_design WHERE team_owner_id = ? AND project_owner_id = ?').bind(row.owner_id, userId).run();
  // …and leave the team's folders (D-224).
  await db.prepare("DELETE FROM design_folder_item WHERE space = 'team' AND project_owner_id = ?").bind(userId).run();
  // They leave every group on the team too (D-211): rejoining the team does not put them back in one.
  await db.prepare("DELETE FROM team_conversation_member WHERE user_id = ? AND conversation_id IN (SELECT id FROM team_conversation WHERE team_owner_id = ? AND kind = 'group')")
    .bind(userId, row.owner_id).run();
  const back = returnPlan(row, now);
  if (options.keepPlan !== true) await setPlan(db, userId, back, now);
  return back;
}

export type LeaveRefusal = 'not-member' | 'owner' | 'locked';

/** A member leaves on their own (D-201): refused for the owner, and while the domain lock holds them. */
export async function memberLeave(db: D1Database, userId: string, now: number):
  Promise<{ readonly ok: true; readonly ownerId: string; readonly role: MemberRole; readonly returnsTo: ReturnPlan } | { readonly ok: false; readonly reason: LeaveRefusal; readonly message: string }> {
  const membership = await membershipOf(db, userId, now);
  if (membership === null) {
    const context = await teamContextOf(db, userId, now);
    return context?.role === 'owner'
      ? { ok: false, reason: 'owner', message: 'You own this team, so you cannot leave it. Your team ends when its plan does.' }
      : { ok: false, reason: 'not-member', message: 'You are not on a team.' };
  }
  if (!can(membership.role, 'leave')) return { ok: false, reason: 'not-member', message: 'You cannot leave this team.' };
  if (membership.lockedBy !== null) return { ok: false, reason: 'locked', message: lockedMessage(membership.lockedBy) };
  const back = await leaveTeam(db, userId, now);
  if (back === null) return { ok: false, reason: 'not-member', message: 'You are not on a team.' };
  return { ok: true, ownerId: membership.ownerId, role: membership.role, returnsTo: back };
}

function base64url(bytes: Uint8Array): string {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function tokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type InviteRefusal = 'not-allowed' | 'bad-role' | 'inactive' | 'no-seats' | 'self' | 'already-member' | 'already-invited' | 'bad-email';

export const INVITE_REFUSALS: Readonly<Record<InviteRefusal, string>> = {
  'not-allowed': 'Only the team’s owner and admins can invite people.',
  'bad-role': 'Choose a role you are allowed to give: admins can invite editors and viewers; only the owner can invite an admin.',
  inactive: 'Your team plan is not active. Renew it to invite people.',
  'no-seats': 'Every seat is taken. Remove someone, or withdraw an invitation, first.',
  self: 'That is the team owner’s own address.',
  'already-member': 'That person is already on your team.',
  'already-invited': 'That address already has an invitation waiting.',
  'bad-email': 'Enter an email address like name@example.com.',
};

/**
 * A new invitation for `email`, as `role`, from the owner or an admin of the
 * team `actorId` is on: the link's token, shown once (only its hash is kept).
 */
export async function createInvite(db: D1Database, actorId: string, rawEmail: string, rawRole: MemberRole | null, now: number):
  Promise<{ readonly ok: true; readonly invite: TeamInvite; readonly token: string; readonly team: Team } | { readonly ok: false; readonly reason: InviteRefusal }> {
  const email = rawEmail.trim().toLowerCase();
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, reason: 'bad-email' };
  const context = await teamContextOf(db, actorId, now);
  if (context === null || !can(context.role, 'invite')) return { ok: false, reason: 'not-allowed' };
  const role = rawRole ?? DEFAULT_MEMBER_ROLE;
  if (!canAssign(context.role, role)) return { ok: false, reason: 'bad-role' };
  const team = await teamOf(db, context.ownerId, now);
  if (team === null) return { ok: false, reason: 'not-allowed' };
  if (!team.active) return { ok: false, reason: 'inactive' };
  if (email === team.ownerEmail.toLowerCase()) return { ok: false, reason: 'self' };
  if (team.members.some((m) => m.email.toLowerCase() === email)) return { ok: false, reason: 'already-member' };
  if (team.invites.some((i) => i.email === email)) return { ok: false, reason: 'already-invited' };
  if (team.used >= team.seats) return { ok: false, reason: 'no-seats' };
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const token = base64url(bytes);
  const invite: TeamInvite = { id: crypto.randomUUID(), email, createdAt: now, expiresAt: now + INVITE_VALID_DAYS * DAY_MS, role };
  await db.prepare('INSERT INTO team_invite (id, owner_id, email, token_hash, created_at, expires_at, role, invited_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(invite.id, context.ownerId, email, await tokenHash(token), invite.createdAt, invite.expiresAt, role, actorId).run();
  return { ok: true, invite, token, team };
}

/** Withdraws an open invitation on the actor's team: the owner any, an admin those for editors and viewers. */
export async function revokeInvite(db: D1Database, actorId: string, inviteId: string, now: number): Promise<{ readonly ok: true; readonly ownerId: string } | { readonly ok: false; readonly reason: 'not-allowed' | 'not-found' }> {
  const context = await teamContextOf(db, actorId, now);
  if (context === null || !can(context.role, 'revoke-invite')) return { ok: false, reason: 'not-allowed' };
  const invite = await db.prepare('SELECT role FROM team_invite WHERE id = ? AND owner_id = ? AND accepted_at IS NULL AND revoked_at IS NULL')
    .bind(inviteId, context.ownerId).first<{ role: string | null }>();
  if (invite === null) return { ok: false, reason: 'not-found' };
  if (!canManage(context.role, storedMemberRole(invite.role))) return { ok: false, reason: 'not-allowed' };
  const result = await db.prepare('UPDATE team_invite SET revoked_at = ? WHERE id = ? AND owner_id = ? AND accepted_at IS NULL AND revoked_at IS NULL')
    .bind(now, inviteId, context.ownerId).run();
  return result.meta.changes === 1 ? { ok: true, ownerId: context.ownerId } : { ok: false, reason: 'not-found' };
}

type InviteRow = { id: string; owner_id: string; email: string; role: string | null; created_at: number; expires_at: number; accepted_at: number | null; revoked_at: number | null };

export type InvitePreview =
  | { readonly state: 'open'; readonly ownerName: string; readonly ownerEmail: string; readonly email: string; readonly expiresAt: number; readonly role: MemberRole }
  | { readonly state: 'expired' | 'used' | 'unknown' };

async function inviteByToken(db: D1Database, token: string): Promise<InviteRow | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  return db.prepare('SELECT id, owner_id, email, role, created_at, expires_at, accepted_at, revoked_at FROM team_invite WHERE token_hash = ?')
    .bind(await tokenHash(token)).first<InviteRow>();
}

/** What the invitation page shows before accepting. */
export async function previewInvite(db: D1Database, token: string, now: number): Promise<InvitePreview> {
  const row = await inviteByToken(db, token);
  if (row === null) return { state: 'unknown' };
  if (row.accepted_at !== null || row.revoked_at !== null) return { state: 'used' };
  if (row.expires_at <= now) return { state: 'expired' };
  const owner = await userRow(db, row.owner_id);
  if (owner === null) return { state: 'unknown' };
  return { state: 'open', ownerName: owner.name, ownerEmail: owner.email, email: row.email, expiresAt: row.expires_at, role: storedMemberRole(row.role) };
}

export type AcceptRefusal = 'unknown' | 'expired' | 'used' | 'wrong-email' | 'own-team' | 'in-a-team' | 'locked' | 'owns-team' | 'inactive' | 'no-seats';

export const ACCEPT_REFUSALS: Readonly<Record<AcceptRefusal, string>> = {
  unknown: 'This invitation link is not one we know. Ask the team owner for a new one.',
  expired: 'This invitation has expired. Ask the team owner to invite you again.',
  used: 'This invitation has already been used or withdrawn.',
  'wrong-email': 'This invitation is for another email address. Sign in with the address it was sent to.',
  'own-team': 'This is your own team: you are on it already, as its owner.',
  'in-a-team': 'You are already on a team. Leave it first, from your team page, then open this invitation again.',
  locked: 'Your organisation manages your place on your current team, so you cannot join another. Ask your team owner.',
  'owns-team': 'Your account pays for a Team plan of its own. A team owner cannot join another team.',
  inactive: 'The team plan is not active at the moment. Ask the team owner to renew it.',
  'no-seats': 'The team has no free seats. Ask the team owner to make room.',
};

/**
 * The signed-in account takes up an invitation, with the role it gives.
 *
 * Its own plan is kept on the membership (D-201): a paid Pro comes back on
 * leaving if it has not ended by then. A 7-day trial running now simply ends:
 * the team's licence takes its place, and leaving does not bring it back.
 * Only the owner of a Team plan of their own is refused.
 */
export async function acceptInvite(db: D1Database, token: string, user: { readonly id: string; readonly email: string }, now: number):
  Promise<{ readonly ok: true; readonly ownerId: string; readonly inviteId: string; readonly role: MemberRole; readonly keptPlan: Plan; readonly endedTrial: boolean } | { readonly ok: false; readonly reason: AcceptRefusal }> {
  const row = await inviteByToken(db, token);
  if (row === null) return { ok: false, reason: 'unknown' };
  if (row.accepted_at !== null || row.revoked_at !== null) return { ok: false, reason: 'used' };
  if (row.expires_at <= now) return { ok: false, reason: 'expired' };
  if (row.email !== user.email.trim().toLowerCase()) return { ok: false, reason: 'wrong-email' };
  if (row.owner_id === user.id) return { ok: false, reason: 'own-team' };
  const current = await membershipOf(db, user.id, now);
  if (current !== null) return { ok: false, reason: current.lockedBy !== null ? 'locked' : 'in-a-team' };
  const me = await userRow(db, user.id);
  if (me === null) return { ok: false, reason: 'unknown' };
  const ownPlan = effectivePlan(me.plan, me.planEndsAt, now);
  if (ownPlan === 'team') return { ok: false, reason: 'owns-team' };
  const team = await teamOf(db, row.owner_id, now);
  if (team === null || !team.active) return { ok: false, reason: 'inactive' };
  // This invitation already holds a seat; anything over means the seats were cut since.
  if (team.used > team.seats) return { ok: false, reason: 'no-seats' };
  const taken = await db.prepare('UPDATE team_invite SET accepted_at = ?, accepted_by = ? WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL')
    .bind(now, user.id, row.id).run();
  if (taken.meta.changes !== 1) return { ok: false, reason: 'used' };
  const role = storedMemberRole(row.role);
  const kept: { plan: Plan; seats: number | null; endsAt: number | null } | null = ownPlan === 'pro' ? { plan: 'pro', seats: null, endsAt: toMs(me.planEndsAt) } : null;
  try {
    await db.prepare('INSERT INTO team_member (user_id, owner_id, joined_at, invite_id, role, own_plan, own_plan_seats, own_plan_ends_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(user.id, row.owner_id, now, row.id, role, kept?.plan ?? null, kept?.seats ?? null, kept?.endsAt ?? null).run();
  } catch {
    return { ok: false, reason: 'in-a-team' };
  }
  // A trial running now ends here; one already over is left as it was.
  const trial = await db.prepare('UPDATE plan_trial SET ends_at = ? WHERE user_id = ? AND started_at <= ? AND ends_at > ?').bind(now, user.id, now, now).run();
  await syncTeam(db, row.owner_id, now);
  return { ok: true, ownerId: row.owner_id, inviteId: row.id, role, keptPlan: kept === null ? 'free' : 'pro', endedTrial: trial.meta.changes === 1 };
}

/** Why someone could not be removed, or their role changed. */
export type ManageRefusal = 'not-allowed' | 'not-found' | 'bad-role';

/** The owner or an admin takes a member off the team; the member goes back to their kept plan, or Free. */
export async function removeMember(db: D1Database, actorId: string, memberId: string, now: number):
  Promise<{ readonly ok: true; readonly ownerId: string; readonly role: MemberRole; readonly returnsTo: ReturnPlan } | { readonly ok: false; readonly reason: ManageRefusal }> {
  const context = await teamContextOf(db, actorId, now);
  if (context === null || !can(context.role, 'remove-member')) return { ok: false, reason: 'not-allowed' };
  const row = await memberRow(db, memberId);
  if (row === null || row.owner_id !== context.ownerId) return { ok: false, reason: 'not-found' };
  const role = storedMemberRole(row.role);
  if (memberId === actorId || !canManage(context.role, role)) return { ok: false, reason: 'not-allowed' };
  const back = await leaveTeam(db, memberId, now);
  if (back === null) return { ok: false, reason: 'not-found' };
  return { ok: true, ownerId: context.ownerId, role, returnsTo: back };
}

/** The owner or an admin changes a member's role, within what each may give. */
export async function changeRole(db: D1Database, actorId: string, memberId: string, to: MemberRole | null, now: number):
  Promise<{ readonly ok: true; readonly ownerId: string; readonly from: MemberRole; readonly to: MemberRole } | { readonly ok: false; readonly reason: ManageRefusal }> {
  if (to === null) return { ok: false, reason: 'bad-role' };
  const context = await teamContextOf(db, actorId, now);
  if (context === null || !can(context.role, 'change-role')) return { ok: false, reason: 'not-allowed' };
  const row = await memberRow(db, memberId);
  if (row === null || row.owner_id !== context.ownerId) return { ok: false, reason: 'not-found' };
  const from = storedMemberRole(row.role);
  if (memberId === actorId || !canChangeRole(context.role, from, to)) return { ok: false, reason: 'not-allowed' };
  if (from !== to) await db.prepare('UPDATE team_member SET role = ? WHERE user_id = ? AND owner_id = ?').bind(to, memberId, context.ownerId).run();
  return { ok: true, ownerId: context.ownerId, from, to };
}
