import { describe, expect, it } from 'vitest';
import { draftProblem, groupPatch, leaveWords, leftWords, selfAddNote } from './groups';
import { GROUP_NAME_MAX, canManageGroups, canModerate, cleanGroupName, eventWords, isMessageEvent, nameList } from './rules';

describe('group names (D-211)', () => {
  it('keeps 1 to 60 characters on one line, spaces collapsed', () => {
    expect(cleanGroupName('  Design \n  team ')).toEqual({ ok: true, name: 'Design team' });
    expect(cleanGroupName('x'.repeat(GROUP_NAME_MAX))).toEqual({ ok: true, name: 'x'.repeat(GROUP_NAME_MAX) });
    expect(cleanGroupName('x'.repeat(GROUP_NAME_MAX + 1)).ok).toBe(false);
    for (const value of ['', '   ', '\t', 42, null, undefined]) expect(cleanGroupName(value).ok).toBe(false);
  });
});

describe('who manages groups, and moderation (D-211)', () => {
  it('lets the owner and admins manage groups, and nobody moderate one', () => {
    expect(['owner', 'admin', 'editor', 'viewer'].map((r) => canManageGroups(r as 'owner'))).toEqual([true, true, false, false]);
    expect(canModerate('owner', 'group')).toBe(false);
    expect(canModerate('admin', 'team')).toBe(true);
  });
});

describe('a group’s own lines (D-211)', () => {
  const names: Record<string, string> = { g: 'Grace', a: 'Alan', j: 'Joan' };
  const nameOf = (id: string): string => names[id] ?? 'someone';
  it('says who did what in plain words', () => {
    expect(eventWords('created', 'Ada', '', nameOf)).toBe('Ada created the group');
    expect(eventWords('self-added', 'Ada', '', nameOf)).toBe('Ada added themselves to the group');
    expect(eventWords('added', 'Ada', '<@g> <@a> <@j>', nameOf)).toBe('Ada added Grace, Alan and Joan');
    expect(eventWords('removed', 'Ada', '<@g>', nameOf)).toBe('Ada removed Grace');
    expect(eventWords('renamed', 'Ada', 'Launch', nameOf)).toBe('Ada renamed the group to “Launch”');
    expect(eventWords('left', 'Ada', '', nameOf)).toBe('Ada left the group');
  });
  it('lists names in English', () => {
    expect(nameList([])).toBe('nobody');
    expect(nameList(['Grace'])).toBe('Grace');
    expect(nameList(['Grace', 'Alan'])).toBe('Grace and Alan');
  });
  it('knows its kinds', () => {
    expect(isMessageEvent('self-added')).toBe(true);
    expect(isMessageEvent('deleted')).toBe(false);
    expect(isMessageEvent(null)).toBe(false);
  });
});

describe('the group form (D-211)', () => {
  it('says what stops a draft being saved', () => {
    expect(draftProblem({ name: 'Design', memberIds: ['a'] })).toBeNull();
    expect(draftProblem({ name: ' ', memberIds: ['a'] })).toBe('Give the group a name.');
    expect(draftProblem({ name: 'Design', memberIds: [] })).toBe('Choose at least one person for the group.');
  });
  it('sends only what changed', () => {
    const before = { name: 'Design', memberIds: ['a', 'b'] };
    expect(groupPatch(before, { name: ' Design ', memberIds: ['b', 'a'] })).toBeNull();
    expect(groupPatch(before, { name: 'Launch', memberIds: ['a', 'b'] })).toEqual({ name: 'Launch' });
    expect(groupPatch(before, { name: 'Design', memberIds: ['a'] })).toEqual({ memberIds: ['a'] });
    expect(groupPatch(before, { name: 'Design', memberIds: ['a', 'c'] })).toEqual({ memberIds: ['a', 'c'] });
  });
  it('warns a manager only when they are about to add themselves', () => {
    expect(selfAddNote('me', ['a'], ['a', 'me'])).toContain('added themselves');
    expect(selfAddNote('me', ['me'], ['me'])).toBeNull();
    expect(selfAddNote('me', ['a'], ['a'])).toBeNull();
  });
});

describe('leaving a group yourself (D-227)', () => {
  it('says what leaving does before it is done', () => {
    const words = leaveWords('Launch crew', 2);
    expect(words.question).toBe('Leave “Launch crew”?');
    const all = words.detail.join(' ');
    expect(all).toContain('stop getting its messages');
    expect(all).toContain('earlier messages stay');
    expect(all).toContain('can add you back');
    expect(all).not.toContain('last person');
  });
  it('tells the last person that the group stays for the owner and admins', () => {
    const words = leaveWords('Launch crew', 0);
    expect(words.detail[words.detail.length - 1]).toBe('You are the last person in it. The group stays for your team’s owner and admins to add people to or delete.');
  });
  it('says it is done', () => {
    expect(leftWords('Launch crew')).toBe('You left “Launch crew”.');
  });
  it('shows the line its people see in the group’s own words', () => {
    expect(eventWords('left', 'Ada', '', () => 'someone')).toBe('Ada left the group');
  });
});
