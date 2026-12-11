import { describe, expect, it } from 'vitest';
import {
  MEMBER_ROLES, TEAM_ACTIONS, TEAM_ROLES, assignableRoles, can, canAssign, canChangeRole, canManage, parseMemberRole, storedMemberRole,
  type TeamAction, type TeamRole,
} from './teamRoles';

/* The permission table (D-201), as the owner's decisions put it. */

const EXPECTED: Record<TeamRole, readonly TeamAction[]> = {
  owner: ['invite', 'revoke-invite', 'remove-member', 'change-role', 'manage-domain', 'see-billing', 'edit-team-designs', 'view-team-designs', 'comment'],
  admin: ['invite', 'revoke-invite', 'remove-member', 'change-role', 'leave', 'edit-team-designs', 'view-team-designs', 'comment'],
  editor: ['leave', 'edit-team-designs', 'view-team-designs', 'comment'],
  viewer: ['leave', 'view-team-designs', 'comment'],
};

describe('team roles (D-201)', () => {
  it('allows exactly what the table says, for every role and action', () => {
    for (const role of TEAM_ROLES) {
      for (const action of TEAM_ACTIONS) {
        expect(can(role, action), `${role} ${action}`).toBe(EXPECTED[role].includes(action));
      }
    }
  });

  it('keeps the domain and billing to the owner, and the owner on the team', () => {
    for (const role of MEMBER_ROLES) {
      expect(can(role, 'manage-domain')).toBe(false);
      expect(can(role, 'see-billing')).toBe(false);
    }
    expect(can('owner', 'leave')).toBe(false);
  });

  it('lets the owner manage everyone but themselves, and an admin only editors and viewers', () => {
    expect(TEAM_ROLES.map((t) => canManage('owner', t))).toEqual([false, true, true, true]);
    expect(TEAM_ROLES.map((t) => canManage('admin', t))).toEqual([false, false, true, true]);
    expect(TEAM_ROLES.map((t) => canManage('editor', t))).toEqual([false, false, false, false]);
    expect(TEAM_ROLES.map((t) => canManage('viewer', t))).toEqual([false, false, false, false]);
  });

  it('only the owner makes or unmakes admins', () => {
    expect(assignableRoles('owner')).toEqual(['admin', 'editor', 'viewer']);
    expect(assignableRoles('admin')).toEqual(['editor', 'viewer']);
    expect(assignableRoles('editor')).toEqual([]);
    expect(canAssign('admin', 'admin')).toBe(false);
    expect(canChangeRole('owner', 'editor', 'admin')).toBe(true);
    expect(canChangeRole('owner', 'admin', 'viewer')).toBe(true);
    expect(canChangeRole('admin', 'editor', 'viewer')).toBe(true);
    expect(canChangeRole('admin', 'viewer', 'admin')).toBe(false);
    expect(canChangeRole('admin', 'admin', 'editor')).toBe(false);
    expect(canChangeRole('admin', 'owner', 'editor')).toBe(false);
    expect(canChangeRole('editor', 'viewer', 'editor')).toBe(false);
  });

  it('reads only known roles, and an unreadable stored one as the least', () => {
    expect(parseMemberRole('editor')).toBe('editor');
    expect(parseMemberRole('owner')).toBeNull();
    expect(parseMemberRole('ADMIN')).toBeNull();
    expect(parseMemberRole(3)).toBeNull();
    expect(storedMemberRole('superuser')).toBe('viewer');
    expect(storedMemberRole(null)).toBe('viewer');
  });
});
