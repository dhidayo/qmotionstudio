import { effectivePlan, parsePlan } from '../../src/entitlements/plan';
import { INVITE_VALID_DAYS } from '../../src/orders/order';
import { DAY_MS } from '../../src/plans/trial';
import { setPlan, toMs } from '../adminData';
import type { D1Database } from '../env';

/**
 * Team seats (D-190). Kept simple, as the owner asked: one team an account,
 * named by its owner; the owner pays; owner and members, no other roles.
 *
 * A member's own `plan`, `planEndsAt` and `planSeats` are set to the
 * owner's with D-189's `setPlan`, so the session, the entitlements and the
 * admin console read a member's plan exactly as an owner's, and it ends on
 * the same day without any job running. `syncTeam` puts them right whenever
 * the owner's plan changes (paid, refunded, changed by an admin).
 *
 * Seats count the owner, the members and the invitations still open.
 */

export type TeamMember = { readonly userId: string; readonly email: string; readonly name: string; readonly joinedAt: number };
export type TeamInvite = { readonly id: string; readonly email: string; readonly createdAt: number; readonly expiresAt: number };

export type Team = {
  readonly ownerId: string;
  readonly ownerEmail: string;
  readonly ownerName: string;
  /** The team plan is in force now. */
  readonly active: boolean;
  readonly seats: number;
  readonly endsAt: number | null;
  readonly members: readonly TeamMember[];
  readonly invites: readonly TeamInvite[];
  /** The owner, the members and the open invitations. */
  readonly used: number;
};

type OwnerRow = { id: string; email: string; name: string; plan: string | null; planEndsAt: string | number | null; planSeats: number | null };

async function ownerRow(db: D1Database, id: string): Promise<OwnerRow | null> {
  return db.prepare('SELECT id, email, name, plan, planEndsAt, planSeats FROM "user" WHERE id = ?').bind(id).first<OwnerRow>();
}

export async function membershipOf(db: D1Database, userId: string): Promise<{ readonly ownerId: string; readonly ownerEmail: string; readonly ownerName: string; readonly joinedAt: number } | null> {
  const row = await db.prepare('SELECT m.owner_id, m.joined_at, u.email, u.name FROM team_member m JOIN "user" u ON u.id = m.owner_id WHERE m.user_id = ?')
    .bind(userId).first<{ owner_id: string; joined_at: number; email: string; name: string }>();
  return row === null ? null : { ownerId: row.owner_id, ownerEmail: row.email, ownerName: row.name, joinedAt: row.joined_at };
}

/**
 * The team this account owns: anyone whose own plan is Team (not given by
 * another team) owns one, even before inviting anybody. Null otherwise.
 */
export async function teamOf(db: D1Database, ownerId: string, now: number): Promise<Team | null> {
  const owner = await ownerRow(db, ownerId);
  if (owner === null || parsePlan(owner.plan) !== 'team') return null;
  if (await membershipOf(db, ownerId) !== null) return null;
  const [members, invites] = await Promise.all([
    db.prepare('SELECT m.user_id, m.joined_at, u.email, u.name FROM team_member m JOIN "user" u ON u.id = m.user_id WHERE m.owner_id = ? ORDER BY m.joined_at')
      .bind(ownerId).all<{ user_id: string; joined_at: number; email: string; name: string }>(),
    db.prepare('SELECT id, email, created_at, expires_at FROM team_invite WHERE owner_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at')
      .bind(ownerId, now).all<{ id: string; email: string; created_at: number; expires_at: number }>(),
  ]);
  const seats = owner.planSeats ?? 0;
  return {
    ownerId,
    ownerEmail: owner.email,
    ownerName: owner.name,
    active: effectivePlan(owner.plan, owner.planEndsAt, now) === 'team',
    seats,
    endsAt: toMs(owner.planEndsAt),
    members: members.results.map((m) => ({ userId: m.user_id, email: m.email, name: m.name, joinedAt: m.joined_at })),
    invites: invites.results.map((i) => ({ id: i.id, email: i.email, createdAt: i.created_at, expiresAt: i.expires_at })),
    used: 1 + members.results.length + invites.results.length,
  };
}

/**
 * Gives every member the owner's plan as it is stored now (D-189's
 * `setPlan`): Team with the owner's seats and end date while the owner's
 * plan is Team, Free otherwise. Returns how many members were set.
 */
export async function syncTeam(db: D1Database, ownerId: string, now: number): Promise<number> {
  const owner = await ownerRow(db, ownerId);
  const { results } = await db.prepare('SELECT user_id FROM team_member WHERE owner_id = ?').bind(ownerId).all<{ user_id: string }>();
  const isTeam = owner !== null && parsePlan(owner.plan) === 'team';
  const endsAt = owner === null ? null : toMs(owner.planEndsAt);
  for (const m of results) {
    await setPlan(db, m.user_id, isTeam ? { plan: 'team', seats: owner.planSeats, endsAt } : { plan: 'free', seats: null, endsAt: null }, now);
  }
  return results.length;
}

/** Takes the account out of the team it is in, back to Free. True when it was in one. */
export async function leaveTeam(db: D1Database, userId: string, now: number, options: { readonly keepPlan?: boolean } = {}): Promise<boolean> {
  const result = await db.prepare('DELETE FROM team_member WHERE user_id = ?').bind(userId).run();
  if (result.meta.changes !== 1) return false;
  if (options.keepPlan !== true) await setPlan(db, userId, { plan: 'free', seats: null, endsAt: null }, now);
  return true;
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

export type InviteRefusal = 'not-owner' | 'inactive' | 'no-seats' | 'self' | 'already-member' | 'already-invited' | 'bad-email';

export const INVITE_REFUSALS: Readonly<Record<InviteRefusal, string>> = {
  'not-owner': 'Only the owner of a Team plan can invite people.',
  inactive: 'Your team plan is not active. Renew it to invite people.',
  'no-seats': 'Every seat is taken. Remove someone, or withdraw an invitation, first.',
  self: 'You are already on your team, as its owner.',
  'already-member': 'That person is already on your team.',
  'already-invited': 'That address already has an invitation waiting.',
  'bad-email': 'Enter an email address like name@example.com.',
};

/** A new invitation for `email`: the link's token, shown once (only its hash is kept). */
export async function createInvite(db: D1Database, ownerId: string, rawEmail: string, now: number):
  Promise<{ readonly ok: true; readonly invite: TeamInvite; readonly token: string; readonly team: Team } | { readonly ok: false; readonly reason: InviteRefusal }> {
  const email = rawEmail.trim().toLowerCase();
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, reason: 'bad-email' };
  const team = await teamOf(db, ownerId, now);
  if (team === null) return { ok: false, reason: 'not-owner' };
  if (!team.active) return { ok: false, reason: 'inactive' };
  if (email === team.ownerEmail.toLowerCase()) return { ok: false, reason: 'self' };
  if (team.members.some((m) => m.email.toLowerCase() === email)) return { ok: false, reason: 'already-member' };
  if (team.invites.some((i) => i.email === email)) return { ok: false, reason: 'already-invited' };
  if (team.used >= team.seats) return { ok: false, reason: 'no-seats' };
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const token = base64url(bytes);
  const invite: TeamInvite = { id: crypto.randomUUID(), email, createdAt: now, expiresAt: now + INVITE_VALID_DAYS * DAY_MS };
  await db.prepare('INSERT INTO team_invite (id, owner_id, email, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(invite.id, ownerId, email, await tokenHash(token), invite.createdAt, invite.expiresAt).run();
  return { ok: true, invite, token, team };
}

export async function revokeInvite(db: D1Database, ownerId: string, inviteId: string, now: number): Promise<boolean> {
  const result = await db.prepare('UPDATE team_invite SET revoked_at = ? WHERE id = ? AND owner_id = ? AND accepted_at IS NULL AND revoked_at IS NULL')
    .bind(now, inviteId, ownerId).run();
  return result.meta.changes === 1;
}

type InviteRow = { id: string; owner_id: string; email: string; created_at: number; expires_at: number; accepted_at: number | null; revoked_at: number | null };

export type InvitePreview =
  | { readonly state: 'open'; readonly ownerName: string; readonly ownerEmail: string; readonly email: string; readonly expiresAt: number }
  | { readonly state: 'expired' | 'used' | 'unknown' };

async function inviteByToken(db: D1Database, token: string): Promise<InviteRow | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  return db.prepare('SELECT id, owner_id, email, created_at, expires_at, accepted_at, revoked_at FROM team_invite WHERE token_hash = ?')
    .bind(await tokenHash(token)).first<InviteRow>();
}

/** What the invitation page shows before accepting. */
export async function previewInvite(db: D1Database, token: string, now: number): Promise<InvitePreview> {
  const row = await inviteByToken(db, token);
  if (row === null) return { state: 'unknown' };
  if (row.accepted_at !== null || row.revoked_at !== null) return { state: 'used' };
  if (row.expires_at <= now) return { state: 'expired' };
  const owner = await ownerRow(db, row.owner_id);
  if (owner === null) return { state: 'unknown' };
  return { state: 'open', ownerName: owner.name, ownerEmail: owner.email, email: row.email, expiresAt: row.expires_at };
}

export type AcceptRefusal = 'unknown' | 'expired' | 'used' | 'wrong-email' | 'own-team' | 'in-a-team' | 'has-plan' | 'inactive' | 'no-seats';

export const ACCEPT_REFUSALS: Readonly<Record<AcceptRefusal, string>> = {
  unknown: 'This invitation link is not one we know. Ask the team owner for a new one.',
  expired: 'This invitation has expired. Ask the team owner to invite you again.',
  used: 'This invitation has already been used or withdrawn.',
  'wrong-email': 'This invitation is for another email address. Sign in with the address it was sent to.',
  'own-team': 'This is your own team: you are on it already, as its owner.',
  'in-a-team': 'You are already on a team. Ask its owner to remove you first.',
  'has-plan': 'Your account has a paid plan of its own. Joining a team would replace it, so ask us to end it first.',
  inactive: 'The team plan is not active at the moment. Ask the team owner to renew it.',
  'no-seats': 'The team has no free seats. Ask the team owner to make room.',
};

/** The signed-in account takes up an invitation. */
export async function acceptInvite(db: D1Database, token: string, user: { readonly id: string; readonly email: string }, now: number):
  Promise<{ readonly ok: true; readonly ownerId: string; readonly inviteId: string } | { readonly ok: false; readonly reason: AcceptRefusal }> {
  const row = await inviteByToken(db, token);
  if (row === null) return { ok: false, reason: 'unknown' };
  if (row.accepted_at !== null || row.revoked_at !== null) return { ok: false, reason: 'used' };
  if (row.expires_at <= now) return { ok: false, reason: 'expired' };
  if (row.email !== user.email.trim().toLowerCase()) return { ok: false, reason: 'wrong-email' };
  if (row.owner_id === user.id) return { ok: false, reason: 'own-team' };
  if (await membershipOf(db, user.id) !== null) return { ok: false, reason: 'in-a-team' };
  const me = await ownerRow(db, user.id);
  if (me !== null && effectivePlan(me.plan, me.planEndsAt, now) !== 'free') return { ok: false, reason: 'has-plan' };
  const team = await teamOf(db, row.owner_id, now);
  if (team === null || !team.active) return { ok: false, reason: 'inactive' };
  // This invitation already holds a seat; anything over means the seats were cut since.
  if (team.used > team.seats) return { ok: false, reason: 'no-seats' };
  const taken = await db.prepare('UPDATE team_invite SET accepted_at = ?, accepted_by = ? WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL')
    .bind(now, user.id, row.id).run();
  if (taken.meta.changes !== 1) return { ok: false, reason: 'used' };
  try {
    await db.prepare('INSERT INTO team_member (user_id, owner_id, joined_at, invite_id) VALUES (?, ?, ?, ?)').bind(user.id, row.owner_id, now, row.id).run();
  } catch {
    return { ok: false, reason: 'in-a-team' };
  }
  await syncTeam(db, row.owner_id, now);
  return { ok: true, ownerId: row.owner_id, inviteId: row.id };
}

/** The owner takes a member off the team; the member is back on Free. */
export async function removeMember(db: D1Database, ownerId: string, memberId: string, now: number): Promise<boolean> {
  const row = await db.prepare('SELECT 1 AS x FROM team_member WHERE user_id = ? AND owner_id = ?').bind(memberId, ownerId).first();
  if (row === null) return false;
  return leaveTeam(db, memberId, now);
}
