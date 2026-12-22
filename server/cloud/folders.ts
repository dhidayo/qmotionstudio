import { PROJECT_ID_PATTERN } from '../../src/cloud/rules';
import {
  FOLDER_ID_PATTERN, PERSONAL_FOLDERS_MAX, TEAM_FOLDERS_MAX, canFileTeamDesign, canManageTeamFolders, cleanFolderName, sameName,
  teamName, type Folder, type FolderItem, type FolderSpace, type FoldersAnswer, type TeamFolders,
} from '../../src/library/folderRules';
import { lapsedTeamDesignMessage } from '../../src/orders/teamLapse';
import type { D1Database } from '../env';
import { teamContextOf, type TeamContext } from '../orders/team';
import { getProject } from './store';
import { shareDesign, teamSpace } from './team';

/**
 * Folders (D-224): "My folders" for a person's own designs and "Team
 * folders" for the designs shared with their team, kept in the account
 * (`design_folder`, `design_folder_item`, migration 0950_folders.sql), so
 * they look the same on every device.
 *
 * Every check starts from the signed-in account: a personal folder is read
 * and changed only by its owner; a team folder only by someone on that team
 * now (`teamContextOf`), with the role the change needs
 * (src/library/folderRules.ts). A folder id from the browser that is not the
 * caller's, or their team's, is "not found", so the answer never says it
 * exists.
 *
 * What is listed is checked again as it is read: a personal item only while
 * its design is in its owner's account, a team item only while the design
 * is shared with that team by someone still on it. So a filing the clean-up
 * missed is never shown, and the design is in No folder.
 */

export type FolderRefusal = { readonly ok: false; readonly status: number; readonly code: string; readonly message: string };
export type Done<T = object> = ({ readonly ok: true } & T) | FolderRefusal;

const refusal = (status: number, code: string, message: string): FolderRefusal => ({ ok: false, status, code, message });
const notFound = (): FolderRefusal => refusal(404, 'NOT_FOUND', 'That folder is not there any more.');
const noTeam = (): FolderRefusal => refusal(403, 'NO_TEAM', 'Team folders come with the Team plan. You are not on a team.');
const ended = (context: TeamContext): FolderRefusal => refusal(403, 'TEAM_ENDED', lapsedTeamDesignMessage({ endedAt: context.endsAt ?? Date.now(), owner: context.role === 'owner' }));
const notManager = (): FolderRefusal => refusal(403, 'FORBIDDEN', 'Only the team owner and admins can make, rename or delete Team folders.');

type FolderRow = { id: string; space: string; owner_id: string; name: string; created_at: number };

const toFolder = (row: FolderRow): Folder => ({ id: row.id, name: row.name, createdAt: row.created_at });

async function foldersOf(db: D1Database, space: FolderSpace, ownerId: string): Promise<FolderRow[]> {
  const { results } = await db.prepare('SELECT id, space, owner_id, name, created_at FROM design_folder WHERE space = ? AND owner_id = ? ORDER BY created_at LIMIT 1000')
    .bind(space, ownerId).all<FolderRow>();
  return results;
}

/** Someone on the team now: its owner, or a member whose row names it. */
const ON_TEAM = '(d.project_owner_id = ?1 OR EXISTS (SELECT 1 FROM team_member m WHERE m.user_id = d.project_owner_id AND m.owner_id = ?1))';

/** The caller's folders and their team's, with what is filed in each. */
export async function listFolders(db: D1Database, me: string, now: number): Promise<FoldersAnswer> {
  const [personalRows, personalItems, context] = await Promise.all([
    foldersOf(db, 'personal', me),
    db.prepare(`SELECT i.folder_id, i.project_owner_id, i.project_id FROM design_folder_item i
                  JOIN design_folder f ON f.id = i.folder_id AND f.space = 'personal' AND f.owner_id = ?1
                  JOIN cloud_project p ON p.owner_id = i.project_owner_id AND p.id = i.project_id
                 WHERE i.space = 'personal' AND i.project_owner_id = ?1`)
      .bind(me).all<{ folder_id: string; project_owner_id: string; project_id: string }>(),
    teamContextOf(db, me, now),
  ]);
  const items = (rows: readonly { folder_id: string; project_owner_id: string; project_id: string }[]): FolderItem[] =>
    rows.map((r) => ({ folderId: r.folder_id, ownerId: r.project_owner_id, projectId: r.project_id }));
  return {
    me,
    personal: { folders: personalRows.map(toFolder), items: items(personalItems.results) },
    team: context === null ? null : await teamFolders(db, context),
  };
}

async function teamFolders(db: D1Database, context: TeamContext): Promise<TeamFolders> {
  const [rows, filed, owner, members] = await Promise.all([
    foldersOf(db, 'team', context.ownerId),
    db.prepare(`SELECT i.folder_id, i.project_owner_id, i.project_id FROM design_folder_item i
                  JOIN design_folder f ON f.id = i.folder_id AND f.space = 'team' AND f.owner_id = ?1
                  JOIN team_design d ON d.project_owner_id = i.project_owner_id AND d.project_id = i.project_id AND d.team_owner_id = ?1
                 WHERE i.space = 'team' AND ${ON_TEAM}`)
      .bind(context.ownerId).all<{ folder_id: string; project_owner_id: string; project_id: string }>(),
    db.prepare('SELECT name, email FROM "user" WHERE id = ?').bind(context.ownerId).first<{ name: string | null; email: string | null }>(),
    db.prepare('SELECT COUNT(*) AS n FROM team_member WHERE owner_id = ?').bind(context.ownerId).first<{ n: number }>(),
  ]);
  return {
    ownerId: context.ownerId,
    name: teamName(owner?.name ?? null, owner?.email ?? null),
    people: 1 + (members?.n ?? 0),
    role: context.role,
    active: context.active,
    canManage: context.active && canManageTeamFolders(context.role),
    canFile: context.active && canFileTeamDesign(context.role, false),
    folders: rows.map(toFolder),
    items: filed.results.map((r) => ({ folderId: r.folder_id, ownerId: r.project_owner_id, projectId: r.project_id })),
  };
}

/** Whose folders a change to `space` touches, if the caller may make it: their own, or their team's. */
async function managedSpace(db: D1Database, me: string, space: FolderSpace, now: number): Promise<Done<{ readonly ownerId: string }>> {
  if (space === 'personal') return { ok: true, ownerId: me };
  const context = await teamContextOf(db, me, now);
  if (context === null) return noTeam();
  if (!canManageTeamFolders(context.role)) return notManager();
  if (!context.active) return ended(context);
  return { ok: true, ownerId: context.ownerId };
}

/** A folder the caller may manage, by its id, or why not. */
async function managedFolder(db: D1Database, me: string, id: string, now: number): Promise<Done<{ readonly row: FolderRow }>> {
  if (!FOLDER_ID_PATTERN.test(id)) return notFound();
  const row = await db.prepare('SELECT id, space, owner_id, name, created_at FROM design_folder WHERE id = ?').bind(id).first<FolderRow>();
  if (row === null) return notFound();
  if (row.space === 'personal') return row.owner_id === me ? { ok: true, row } : notFound();
  const context = await teamContextOf(db, me, now);
  if (context === null || context.ownerId !== row.owner_id) return notFound();
  if (!canManageTeamFolders(context.role)) return notManager();
  if (!context.active) return ended(context);
  return { ok: true, row };
}

const parseSpace = (value: unknown): FolderSpace | null => (value === 'personal' || value === 'team' ? value : null);

function nameTaken(rows: readonly FolderRow[], name: string, except: string | null = null): FolderRefusal | null {
  const clash = rows.find((r) => r.id !== except && sameName(r.name, name));
  return clash === undefined ? null : refusal(409, 'NAME_TAKEN', `There is already a folder called “${clash.name}”.`);
}

/** A new folder, of the caller's own or, for the team's owner and admins, of the team's. */
export async function createFolder(db: D1Database, me: string, input: Record<string, unknown>, now: number): Promise<Done<{ readonly folder: Folder; readonly space: FolderSpace; readonly ownerId: string }>> {
  const space = parseSpace(input['space']);
  if (space === null) return refusal(400, 'BAD_REQUEST', 'Say whether the folder is yours or the team’s.');
  const cleaned = cleanFolderName(input['name']);
  if (!cleaned.ok) return refusal(400, 'BAD_NAME', cleaned.message);
  const where = await managedSpace(db, me, space, now);
  if (!where.ok) return where;
  const rows = await foldersOf(db, space, where.ownerId);
  const max = space === 'personal' ? PERSONAL_FOLDERS_MAX : TEAM_FOLDERS_MAX;
  if (rows.length >= max) {
    return refusal(409, 'TOO_MANY', `${space === 'personal' ? 'You have' : 'Your team has'} ${String(max)} folders, the most there can be. Delete one you no longer use first.`);
  }
  const taken = nameTaken(rows, cleaned.name);
  if (taken !== null) return taken;
  const folder: Folder = { id: crypto.randomUUID(), name: cleaned.name, createdAt: now };
  await db.prepare('INSERT INTO design_folder (id, space, owner_id, name, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(folder.id, space, where.ownerId, folder.name, me, now, now).run();
  return { ok: true, folder, space, ownerId: where.ownerId };
}

export async function renameFolder(db: D1Database, me: string, id: string, input: Record<string, unknown>, now: number): Promise<Done<{ readonly space: FolderSpace; readonly before: string; readonly name: string }>> {
  const found = await managedFolder(db, me, id, now);
  if (!found.ok) return found;
  const cleaned = cleanFolderName(input['name']);
  if (!cleaned.ok) return refusal(400, 'BAD_NAME', cleaned.message);
  const space = found.row.space as FolderSpace;
  const taken = nameTaken(await foldersOf(db, space, found.row.owner_id), cleaned.name, id);
  if (taken !== null) return taken;
  await db.prepare('UPDATE design_folder SET name = ?, updated_at = ? WHERE id = ?').bind(cleaned.name, now, id).run();
  return { ok: true, space, before: found.row.name, name: cleaned.name };
}

/** Deletes a folder. Its designs are not touched: they are back in No folder. */
export async function deleteFolder(db: D1Database, me: string, id: string, now: number): Promise<Done<{ readonly space: FolderSpace; readonly name: string }>> {
  const found = await managedFolder(db, me, id, now);
  if (!found.ok) return found;
  await db.prepare('DELETE FROM design_folder_item WHERE folder_id = ?').bind(id).run();
  await db.prepare('DELETE FROM design_folder WHERE id = ?').bind(id).run();
  return { ok: true, space: found.row.space as FolderSpace, name: found.row.name };
}

const OWNER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type Filed = Done<{ readonly folderId: string | null; readonly shared: boolean }>;

/**
 * Puts one design in a folder (`folderId`), or takes it out of the folder of
 * that kind it is in (`folderId` null).
 *
 * My folders: the caller's own designs, saved to their account.
 *
 * Team folders: a design shared with the caller's team, by someone who can
 * change it. The caller's own design that is not shared yet goes into a
 * Team folder only with `share: true`, which the studio sends after saying
 * who will see it; it is then shared with the team, as Share does.
 */
export async function fileDesign(db: D1Database, me: string, input: Record<string, unknown>, now: number): Promise<Filed> {
  const space = parseSpace(input['space']);
  const ownerId = input['ownerId'];
  const projectId = input['projectId'];
  const folderId = input['folderId'];
  if (space === null || typeof ownerId !== 'string' || !OWNER_ID_PATTERN.test(ownerId) || typeof projectId !== 'string' || !PROJECT_ID_PATTERN.test(projectId)
    || !(folderId === null || (typeof folderId === 'string' && FOLDER_ID_PATTERN.test(folderId)))) {
    return refusal(400, 'BAD_REQUEST', 'Say which design and which folder.');
  }
  return space === 'personal'
    ? filePersonal(db, me, ownerId, projectId, folderId, now)
    : fileTeam(db, me, ownerId, projectId, folderId, input['share'] === true, now);
}

async function folderIn(db: D1Database, id: string, space: FolderSpace, ownerId: string): Promise<boolean> {
  const row = await db.prepare('SELECT id FROM design_folder WHERE id = ? AND space = ? AND owner_id = ?').bind(id, space, ownerId).first<{ id: string }>();
  return row !== null;
}

async function place(db: D1Database, space: FolderSpace, ownerId: string, projectId: string, folderId: string | null, me: string, now: number): Promise<void> {
  if (folderId === null) {
    await db.prepare('DELETE FROM design_folder_item WHERE space = ? AND project_owner_id = ? AND project_id = ?').bind(space, ownerId, projectId).run();
    return;
  }
  await db.prepare(`INSERT INTO design_folder_item (space, project_owner_id, project_id, folder_id, filed_by, filed_at) VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT (space, project_owner_id, project_id) DO UPDATE SET folder_id = excluded.folder_id, filed_by = excluded.filed_by, filed_at = excluded.filed_at`)
    .bind(space, ownerId, projectId, folderId, me, now).run();
}

async function filePersonal(db: D1Database, me: string, ownerId: string, projectId: string, folderId: string | null, now: number): Promise<Filed> {
  // My folders hold the caller's own designs only; anyone else's id names nothing here.
  if (ownerId !== me) return refusal(404, 'NOT_FOUND', 'That design is not in your account.');
  if (await getProject(db, me, projectId) === null) {
    return refusal(404, 'NOT_SAVED', 'Save this design to your account first, then put it in a folder.');
  }
  if (folderId !== null && !await folderIn(db, folderId, 'personal', me)) return notFound();
  await place(db, 'personal', me, projectId, folderId, me, now);
  return { ok: true, folderId, shared: false };
}

async function fileTeam(db: D1Database, me: string, ownerId: string, projectId: string, folderId: string | null, share: boolean, now: number): Promise<Filed> {
  const context = await teamContextOf(db, me, now);
  if (context === null) return noTeam();
  const space = await teamSpace(db, me, ownerId, projectId, now);
  if (space === null || (!space.shared && !space.sharer)) return refusal(404, 'NOT_SHARED', 'That design is not shared with your team.');
  if (!canFileTeamDesign(context.role, space.sharer)) {
    return refusal(403, 'VIEW_ONLY', 'You can see the team’s folders, but only people who can change a design can move it.');
  }
  if (!context.active) return ended(context);
  if (folderId !== null && !await folderIn(db, folderId, 'team', context.ownerId)) return notFound();
  let shared = false;
  if (!space.shared) {
    // The caller's own design, not yet the team's: nothing to take out, and nothing goes in unasked.
    if (folderId === null) return { ok: true, folderId: null, shared: false };
    if (await getProject(db, me, projectId) === null) {
      return refusal(404, 'NOT_SAVED', 'Save this design to your account first, then put it in a Team folder.');
    }
    if (!share) {
      return refusal(409, 'NEEDS_SHARE', 'Putting this design in a Team folder shares it with your team. Confirm that first.');
    }
    const result = await shareDesign(db, me, projectId, now);
    if (!result.ok) return refusal(result.status, result.code, result.message);
    shared = true;
  }
  await place(db, 'team', ownerId, projectId, folderId, me, now);
  return { ok: true, folderId, shared };
}
