import { describe, expect, it } from 'vitest';
import {
  FOLDER_NAME_MAX, canFileTeamDesign, canManageTeamFolders, cleanFolderName, filterByFolder, folderCounts, folderIndex, folderOf,
  peopleWords, sameName, sortFolders, teamFoldersNote, teamName,
  type FolderDesign, type FoldersAnswer,
} from './folderRules';
import { viewLabel } from './FolderRail';
import { whoWillSee } from './MoveToFolderDialog';

/* Folders (D-224): names, roles, and which designs a folder view shows. */

type Design = { readonly id: string; readonly owner: string; readonly shared: boolean };
const describeDesign = (d: Design): FolderDesign => ({ ownerId: d.owner, projectId: d.id, onTeam: d.shared });

const ME = 'me';
const designs: Design[] = [
  { id: 'poster', owner: ME, shared: false },
  { id: 'reel', owner: ME, shared: true },
  { id: 'menu', owner: ME, shared: false },
  { id: 'teaser', owner: 'ada', shared: true },
  { id: 'flyer', owner: 'ada', shared: true },
];

const answer: FoldersAnswer = {
  me: ME,
  personal: {
    folders: [{ id: 'p1', name: 'Clients', createdAt: 1 }, { id: 'p2', name: 'drafts', createdAt: 2 }],
    items: [{ folderId: 'p1', ownerId: ME, projectId: 'poster' }, { folderId: 'p1', ownerId: ME, projectId: 'reel' }],
  },
  team: {
    ownerId: 'grace', name: 'Grace’s team', people: 6, role: 'editor', active: true, canManage: false, canFile: true,
    folders: [{ id: 't1', name: 'Campaigns', createdAt: 1 }],
    items: [{ folderId: 't1', ownerId: ME, projectId: 'reel' }, { folderId: 't1', ownerId: 'ada', projectId: 'teaser' }],
  },
};
const index = folderIndex(answer);
const ids = (list: readonly Design[]): string[] => list.map((d) => d.id);

describe('folder names (D-224)', () => {
  it('keeps one clean line, and refuses empty and too long names', () => {
    expect(cleanFolderName('  Client \n\t work  ')).toEqual({ ok: true, name: 'Client work' });
    expect(cleanFolderName('Spring\u202e sale\u200b')).toEqual({ ok: true, name: 'Spring sale' });
    expect(cleanFolderName('x'.repeat(FOLDER_NAME_MAX))).toEqual({ ok: true, name: 'x'.repeat(FOLDER_NAME_MAX) });
    // Counted in characters a person sees, not code units.
    expect(cleanFolderName('🎬'.repeat(FOLDER_NAME_MAX)).ok).toBe(true);
    expect(cleanFolderName('x'.repeat(FOLDER_NAME_MAX + 1)).ok).toBe(false);
    expect(cleanFolderName('   ')).toEqual({ ok: false, message: 'Give the folder a name.' });
    expect(cleanFolderName(42).ok).toBe(false);
  });

  it('treats names that differ only in case as the same, and sorts as a person reads', () => {
    expect(sameName('Clients', 'CLIENTS')).toBe(true);
    expect(sameName('Café', 'Cafe')).toBe(false);
    expect(sortFolders([{ id: 'a', name: 'Week 10', createdAt: 1 }, { id: 'b', name: 'week 9', createdAt: 2 }, { id: 'c', name: 'Archive', createdAt: 3 }]).map((f) => f.name))
      .toEqual(['Archive', 'week 9', 'Week 10']);
  });
});

describe('who may change Team folders (D-224)', () => {
  it('lets the owner and admins manage them, editors and the sharer file, and viewers only read', () => {
    expect(canManageTeamFolders('owner')).toBe(true);
    expect(canManageTeamFolders('admin')).toBe(true);
    expect(canManageTeamFolders('editor')).toBe(false);
    expect(canManageTeamFolders('viewer')).toBe(false);
    expect(canManageTeamFolders(null)).toBe(false);
    expect(canFileTeamDesign('editor', false)).toBe(true);
    expect(canFileTeamDesign('viewer', false)).toBe(false);
    expect(canFileTeamDesign('viewer', true)).toBe(true);
    expect(canFileTeamDesign(null, false)).toBe(false);
    expect(teamFoldersNote('viewer', true)).toMatch(/see the team’s folders but not change them/);
    expect(teamFoldersNote('owner', true)).toBeNull();
    expect(teamFoldersNote('owner', false)).toMatch(/licence has ended/);
  });

  it('names the team and its people plainly', () => {
    expect(teamName('Grace', 'grace@example.test')).toBe('Grace’s team');
    expect(teamName('', 'grace@example.test')).toBe('grace@example.test’s team');
    expect(teamName(null, null)).toBe('Your team');
    expect(peopleWords(1)).toBe('1 person');
    expect(peopleWords(6)).toBe('6 people');
  });
});

describe('filterByFolder (D-224)', () => {
  it('shows every design, whatever its folder, when no folder is chosen (Recent and All designs)', () => {
    expect(ids(filterByFolder(designs, null, index, describeDesign))).toEqual(ids(designs));
  });

  it('shows a folder’s designs, in the order given', () => {
    expect(ids(filterByFolder(designs, { space: 'personal', folderId: 'p1' }, index, describeDesign))).toEqual(['poster', 'reel']);
    expect(ids(filterByFolder(designs, { space: 'team', folderId: 't1' }, index, describeDesign))).toEqual(['reel', 'teaser']);
    expect(filterByFolder(designs, { space: 'personal', folderId: 'p2' }, index, describeDesign)).toEqual([]);
  });

  it('shows the person’s own designs in none of their folders, and the team’s in none of the team’s', () => {
    expect(ids(filterByFolder(designs, { space: 'personal', folderId: null }, index, describeDesign))).toEqual(['menu']);
    expect(ids(filterByFolder(designs, { space: 'team', folderId: null }, index, describeDesign))).toEqual(['flyer']);
  });

  it('puts a design back in No folder when its folder is gone, or when it stops being shared', () => {
    const gone = folderIndex({ ...answer, personal: { folders: [], items: [] } });
    expect(ids(filterByFolder(designs, { space: 'personal', folderId: null }, gone, describeDesign))).toEqual(['poster', 'reel', 'menu']);
    const unshared = designs.map((d) => (d.id === 'reel' ? { ...d, shared: false } : d));
    expect(ids(filterByFolder(unshared, { space: 'team', folderId: 't1' }, index, describeDesign))).toEqual(['teaser']);
    expect(folderOf(index, 'team', { ownerId: ME, projectId: 'reel', onTeam: false })).toBeNull();
    // Someone else's design is never in one of my folders, whatever an item says.
    expect(folderOf(index, 'personal', { ownerId: 'ada', projectId: 'poster', onTeam: true })).toBeNull();
  });

  it('counts each folder’s designs and those in none', () => {
    const counts = folderCounts(designs, index, describeDesign);
    expect(counts.byFolder.get('p1')).toBe(2);
    expect(counts.byFolder.get('t1')).toBe(2);
    expect(counts.byFolder.get('p2')).toBeUndefined();
    expect(counts.noFolder).toEqual({ personal: 1, team: 1 });
  });

  it('shows nothing in a folder before the folders are known', () => {
    const empty = folderIndex(null);
    expect(filterByFolder(designs, { space: 'personal', folderId: 'p1' }, empty, describeDesign)).toEqual([]);
    expect(ids(filterByFolder(designs, null, empty, describeDesign))).toEqual(ids(designs));
  });
});

describe('the words around folders (D-224)', () => {
  it('names the chosen view for the phone’s button', () => {
    expect(viewLabel(null, answer)).toBe('All designs');
    expect(viewLabel({ space: 'team', folderId: 't1' }, answer)).toBe('Campaigns');
    expect(viewLabel({ space: 'personal', folderId: null }, answer)).toBe('My designs in no folder');
    expect(viewLabel({ space: 'personal', folderId: 'gone' }, answer)).toBe('All designs');
  });

  it('says who will see a design in a Team folder, and that filing an unshared one shares it', () => {
    const team = { name: 'Grace’s team', people: 6 };
    const shared = whoWillSee(team, 'Campaigns', 'Spring launch', true);
    expect(shared.title).toBe('Move to “Campaigns”?');
    expect(shared.lines.join(' ')).toContain('Grace’s team: 6 people');
    const sharing = whoWillSee(team, 'Campaigns', 'Spring launch', false);
    expect(sharing.title).toBe('Share with Grace’s team?');
    expect(sharing.lines[0]).toBe('Putting “Spring launch” in “Campaigns” shares it with Grace’s team. Everyone on the team will see it (Grace’s team: 6 people).');
  });
});
