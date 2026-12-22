import { ROLE_LABELS, type TeamRole } from '../orders/teamRoles';

/**
 * Folders (D-224): the rules the studio and the server both read, so the
 * page never offers what the server would refuse, and the server never
 * trusts the page.
 *
 * Two kinds, one level deep:
 *
 *   My folders     a person's own designs, in their account. Anyone signed in.
 *   Team folders   the designs shared with their team, on the Team plan.
 *
 * A design is in at most one of the person's folders and, while it is
 * shared, at most one of the team's. A folder only says where a design is
 * filed: every design still appears in Recent and All designs.
 *
 * Who may do what with Team folders:
 *
 *   owner, admin   make, rename and delete them; file any team design
 *   editor         file the team designs they can change (all of them)
 *   viewer         see them, change nothing
 *   the sharer     may always file their own design, whatever their role now
 *
 * Nothing changes on a team whose licence has ended; its folders stay
 * readable. Pure and free of `import.meta.env`, like src/orders/teamRoles.ts.
 */

/** Where the Worker answers for folders. */
export const FOLDERS_API = '/api/folders';

export type FolderSpace = 'personal' | 'team';

/** The longest folder name, in characters. */
export const FOLDER_NAME_MAX = 60;
/** The most folders a person keeps for their own designs. */
export const PERSONAL_FOLDERS_MAX = 200;
/** The most folders a team keeps. */
export const TEAM_FOLDERS_MAX = 200;
/** A folder id, as the server makes them (a UUID). */
export const FOLDER_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

export type CleanedName = { readonly ok: true; readonly name: string } | { readonly ok: false; readonly message: string };

/**
 * A folder's name as typed: one line, no control or invisible characters,
 * spaces collapsed, trimmed; an error if empty or too long.
 */
export function cleanFolderName(value: unknown): CleanedName {
  if (typeof value !== 'string') return { ok: false, message: 'Give the folder a name.' };
  const name = value
    .normalize('NFC')
    // Control characters, and the invisible ones that reorder or hide text.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (name.length === 0) return { ok: false, message: 'Give the folder a name.' };
  if (characters(name) > FOLDER_NAME_MAX) return { ok: false, message: `A folder name can be up to ${String(FOLDER_NAME_MAX)} characters.` };
  return { ok: true, name };
}

/** How many characters a name has, counting a character outside the basic set (an emoji) once, not twice. */
function characters(text: string): number {
  let n = 0;
  for (const _ of text) n += 1;
  return n;
}

/** Two names that read the same, ignoring case. */
export function sameName(a: string, b: string): boolean {
  return a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;
}

/** Making, renaming and deleting Team folders: the team's owner and admins. */
export function canManageTeamFolders(role: TeamRole | null): boolean {
  return role === 'owner' || role === 'admin';
}

/** Putting a team design in a Team folder, or taking it out: whoever can change it. */
export function canFileTeamDesign(role: TeamRole | null, isSharer: boolean): boolean {
  return isSharer || role === 'owner' || role === 'admin' || role === 'editor';
}

/** What a viewer, say, is told beside Team folders. */
export function teamFoldersNote(role: TeamRole | null, active: boolean): string | null {
  if (!active) return 'Your team’s licence has ended. Its folders can be seen but not changed.';
  if (role === 'viewer') return `As a ${ROLE_LABELS.viewer.toLowerCase()}, you can see the team’s folders but not change them.`;
  if (role === 'editor') return 'You can put team designs in these folders. The team owner and admins make and name them.';
  return null;
}

/* ── What the API sends ────────────────────────────────────────────────── */

export type Folder = {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
};

/** A design filed in a folder: whose space it is in, and its id there. */
export type FolderItem = {
  readonly folderId: string;
  readonly ownerId: string;
  readonly projectId: string;
};

export type TeamFolders = {
  /** The team, named by the account that pays for it. */
  readonly ownerId: string;
  /** "Grace’s team": how the team is named to the people on it. */
  readonly name: string;
  /** Everyone on the team: the owner and every member. */
  readonly people: number;
  readonly role: TeamRole;
  readonly active: boolean;
  readonly canManage: boolean;
  /** Whether this person may file team designs at all (their own, at least). */
  readonly canFile: boolean;
  readonly folders: readonly Folder[];
  readonly items: readonly FolderItem[];
};

export type FoldersAnswer = {
  /** Who is asking: their own designs are the ones with this owner. */
  readonly me: string;
  readonly personal: { readonly folders: readonly Folder[]; readonly items: readonly FolderItem[] };
  /** Null for someone on no team. */
  readonly team: TeamFolders | null;
};

/** How a team is named to the people on it: its owner's name, or address. */
export function teamName(ownerName: string | null, ownerEmail: string | null): string {
  const who = ownerName !== null && ownerName.trim() !== '' ? ownerName.trim() : ownerEmail ?? '';
  return who === '' ? 'Your team' : `${who}’s team`;
}

/** "3 people" or "1 person". */
export function peopleWords(count: number): string {
  return `${String(count)} ${count === 1 ? 'person' : 'people'}`;
}

/* ── Choosing what to show ─────────────────────────────────────────────── */

/**
 * Which designs a list shows: every design (null), those in one folder, or
 * those in none ("No folder", `folderId` null) of one kind.
 */
export type FolderView = { readonly space: FolderSpace; readonly folderId: string | null } | null;

/** What `filterByFolder` needs to know of a design. */
export type FolderDesign = {
  /** Whose space it is in. */
  readonly ownerId: string;
  readonly projectId: string;
  /** Shared with the person's team now. */
  readonly onTeam: boolean;
};

export const itemKey = (ownerId: string, projectId: string): string => `${ownerId}\u0000${projectId}`;

/** Where each design is filed, by kind, from the API's answer. */
export type FolderIndex = {
  readonly me: string;
  readonly personal: ReadonlyMap<string, string>;
  readonly team: ReadonlyMap<string, string>;
};

export function folderIndex(answer: FoldersAnswer | null): FolderIndex {
  const index = (items: readonly FolderItem[]): Map<string, string> => new Map(items.map((i) => [itemKey(i.ownerId, i.projectId), i.folderId]));
  return {
    me: answer?.me ?? '',
    personal: index(answer?.personal.items ?? []),
    team: index(answer?.team?.items ?? []),
  };
}

/** The folder a design is in, of one kind, or null. */
export function folderOf(index: FolderIndex, space: FolderSpace, design: FolderDesign): string | null {
  if (space === 'personal' && design.ownerId !== index.me) return null;
  if (space === 'team' && !design.onTeam) return null;
  return (space === 'personal' ? index.personal : index.team).get(itemKey(design.ownerId, design.projectId)) ?? null;
}

/**
 * The designs a folder view shows, in the order given. Null shows them all,
 * whatever their folder, which is what Recent and All designs ask. My
 * folders' "No folder" is the person's own designs in none of their folders;
 * Team folders' is the team's designs in none of the team's. A folder that
 * no longer exists shows nothing (its designs are back in No folder).
 */
export function filterByFolder<T>(designs: readonly T[], view: FolderView, index: FolderIndex, describe: (design: T) => FolderDesign): T[] {
  if (view === null) return [...designs];
  return designs.filter((design) => {
    const d = describe(design);
    if (view.space === 'personal' ? d.ownerId !== index.me : !d.onTeam) return false;
    return folderOf(index, view.space, d) === view.folderId;
  });
}

/** How many designs each folder holds, and how many of each kind are in none. */
export function folderCounts<T>(designs: readonly T[], index: FolderIndex, describe: (design: T) => FolderDesign): {
  readonly byFolder: ReadonlyMap<string, number>;
  readonly noFolder: { readonly personal: number; readonly team: number };
} {
  const byFolder = new Map<string, number>();
  let personal = 0;
  let team = 0;
  for (const design of designs) {
    const d = describe(design);
    if (d.ownerId === index.me) {
      const at = folderOf(index, 'personal', d);
      if (at === null) personal += 1; else byFolder.set(at, (byFolder.get(at) ?? 0) + 1);
    }
    if (d.onTeam) {
      const at = folderOf(index, 'team', d);
      if (at === null) team += 1; else byFolder.set(at, (byFolder.get(at) ?? 0) + 1);
    }
  }
  return { byFolder, noFolder: { personal, team } };
}

/** Folders in the order the rail shows them: by name, as a person reads them. */
export function sortFolders(folders: readonly Folder[]): Folder[] {
  return [...folders].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || a.createdAt - b.createdAt);
}
