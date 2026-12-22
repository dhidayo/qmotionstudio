import type { Page, Route } from '@playwright/test';
import {
  FOLDERS_API, canFileTeamDesign, canManageTeamFolders, cleanFolderName, sameName,
  type Folder, type FolderItem, type FoldersAnswer,
} from '../../src/library/folderRules';
import type { TeamRole } from '../../src/orders/teamRoles';

/**
 * A stand-in for `/api/folders` (D-224), for the specs that run against Vite
 * alone: the folders harness and its review pictures. It keeps the folders
 * in memory and answers by the same rules as the Worker (the real API is
 * tested in server/folders.test.ts): "me" on Grace's team of six, with the
 * role the test gives. Designs shared with the team: "reel" (mine),
 * "teaser" and "flyer" (Ada's).
 */

export type FakeFolders = {
  /** Every change the page sent, in order. */
  readonly sent: { method: string; path: string; body: Record<string, unknown> }[];
  readonly state: () => FoldersAnswer;
};

const SHARED_AT_START = ['me/reel', 'ada/teaser', 'ada/flyer'];
const SAVED = new Set(['me/poster', 'me/reel', 'me/menu']);

export async function fakeFolders(page: Page, role: TeamRole | null = 'editor'): Promise<FakeFolders> {
  let personal: Folder[] = [
    { id: 'p-clients', name: 'Clients', createdAt: 1 },
    { id: 'p-ideas', name: 'Ideas', createdAt: 2 },
  ];
  let team: Folder[] = [
    { id: 't-campaigns', name: 'Campaigns', createdAt: 1 },
    { id: 't-brand', name: 'Brand', createdAt: 2 },
  ];
  let personalItems: FolderItem[] = [{ folderId: 'p-clients', ownerId: 'me', projectId: 'poster' }];
  let teamItems: FolderItem[] = [{ folderId: 't-campaigns', ownerId: 'ada', projectId: 'teaser' }];
  let next = 0;
  const SHARED = new Set(SHARED_AT_START);
  const sent: FakeFolders['sent'] = [];

  const state = (): FoldersAnswer => ({
    me: 'me',
    personal: { folders: personal, items: personalItems },
    team: role === null ? null : {
      ownerId: 'grace', name: 'Grace’s team', people: 6, role, active: true,
      canManage: canManageTeamFolders(role), canFile: canFileTeamDesign(role, false),
      folders: team, items: teamItems.filter((i) => SHARED.has(`${i.ownerId}/${i.projectId}`)),
    },
  });

  const answer = (route: Route, status: number, body: unknown): Promise<void> =>
    route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
  const refuse = (route: Route, status: number, code: string, message: string): Promise<void> => answer(route, status, { code, message });

  await page.route(`**${FOLDERS_API}**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice(FOLDERS_API.length);
    const method = request.method();
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    if (method !== 'GET') sent.push({ method, path, body });
    if (method === 'GET' && path === '') return answer(route, 200, state());

    if (method === 'POST' && path === '') {
      const space = body['space'];
      if (space === 'team' && (role === null || !canManageTeamFolders(role))) return refuse(route, 403, 'FORBIDDEN', 'Only the team owner and admins can make, rename or delete Team folders.');
      const cleaned = cleanFolderName(body['name']);
      if (!cleaned.ok) return refuse(route, 400, 'BAD_NAME', cleaned.message);
      const list = space === 'team' ? team : personal;
      const clash = list.find((f) => sameName(f.name, cleaned.name));
      if (clash !== undefined) return refuse(route, 409, 'NAME_TAKEN', `There is already a folder called “${clash.name}”.`);
      next += 1;
      const folder: Folder = { id: `new-${String(next)}`, name: cleaned.name, createdAt: 100 + next };
      if (space === 'team') team = [...team, folder]; else personal = [...personal, folder];
      return answer(route, 201, { ok: true, folder });
    }

    const id = /^\/([A-Za-z0-9-]+)$/.exec(path)?.[1];
    if (id !== undefined && id !== 'items' && (method === 'PATCH' || method === 'DELETE')) {
      const isTeam = team.some((f) => f.id === id);
      if (!isTeam && !personal.some((f) => f.id === id)) return refuse(route, 404, 'NOT_FOUND', 'That folder is not there any more.');
      if (isTeam && (role === null || !canManageTeamFolders(role))) return refuse(route, 403, 'FORBIDDEN', 'Only the team owner and admins can make, rename or delete Team folders.');
      if (method === 'DELETE') {
        personal = personal.filter((f) => f.id !== id);
        team = team.filter((f) => f.id !== id);
        personalItems = personalItems.filter((i) => i.folderId !== id);
        teamItems = teamItems.filter((i) => i.folderId !== id);
        return answer(route, 200, { ok: true });
      }
      const cleaned = cleanFolderName(body['name']);
      if (!cleaned.ok) return refuse(route, 400, 'BAD_NAME', cleaned.message);
      const rename = (list: Folder[]): Folder[] => list.map((f) => (f.id === id ? { ...f, name: cleaned.name } : f));
      personal = rename(personal);
      team = rename(team);
      return answer(route, 200, { ok: true, name: cleaned.name });
    }

    if (method === 'PUT' && path === '/items') {
      const ownerId = String(body['ownerId']);
      const projectId = String(body['projectId']);
      const folderId = (body['folderId'] ?? null) as string | null;
      const key = `${ownerId}/${projectId}`;
      if (!SAVED.has(key) && ownerId === 'me') return refuse(route, 404, 'NOT_SAVED', 'Save this design to your account first, then put it in a folder.');
      if (body['space'] === 'personal') {
        if (ownerId !== 'me') return refuse(route, 404, 'NOT_FOUND', 'That design is not in your account.');
        personalItems = personalItems.filter((i) => `${i.ownerId}/${i.projectId}` !== key);
        if (folderId !== null) personalItems = [...personalItems, { folderId, ownerId, projectId }];
        return answer(route, 200, { ok: true, folderId, shared: false });
      }
      if (role === null) return refuse(route, 403, 'NO_TEAM', 'You are not on a team.');
      if (!canFileTeamDesign(role, ownerId === 'me')) return refuse(route, 403, 'VIEW_ONLY', 'Only people who can change a design can move it.');
      let shared = false;
      if (!SHARED.has(key)) {
        if (body['share'] !== true) return refuse(route, 409, 'NEEDS_SHARE', 'Putting this design in a Team folder shares it with your team. Confirm that first.');
        SHARED.add(key);
        shared = true;
      }
      teamItems = teamItems.filter((i) => `${i.ownerId}/${i.projectId}` !== key);
      if (folderId !== null) teamItems = [...teamItems, { folderId, ownerId, projectId }];
      return answer(route, 200, { ok: true, folderId, shared });
    }
    return refuse(route, 404, 'NOT_FOUND', 'There is nothing here.');
  });
  return { sent, state };
}
