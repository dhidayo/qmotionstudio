import { useSyncExternalStore } from 'react';
import { canEditTeamDesign, type TeamDesignSummary, type TeamDesignsAnswer } from './teamDesigns';
import { forgetTeamLink, readTeamLinks, writeTeamLink, type StoredTeamLink } from './meta';

/**
 * Which projects on this device are team designs (D-202), and the team as
 * the server last described it.
 *
 * A team design opened by a member is written to this device as an ordinary
 * project with the same id, so the editor needs nothing new. What makes it
 * a team design is its link: whose space it saves to, and the person's role
 * there. The sync reads the link to send it to that space, or, for a
 * viewer, not at all; the studio reads it for the banner and the Comments
 * button. The links are refreshed from `/api/cloud/team` whenever the list
 * is read, and the server checks every request whatever they say.
 */

export type TeamLink = StoredTeamLink;
export type TeamState = TeamDesignsAnswer['team'];

let account: string | null = null;
let links = new Map<string, TeamLink>();
let team: TeamState = null;
let designs: readonly TeamDesignSummary[] = [];
let revision = 0;
const listeners = new Set<() => void>();

function changed(): void {
  revision += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Reads this account's links from the device, once it is known who is signed in. */
export async function loadTeamLinks(who: string | null): Promise<void> {
  if (who === account && (who === null || links.size > 0)) return;
  account = who;
  links = who === null ? new Map<string, TeamLink>() : await readTeamLinks(who);
  if (who === null) { team = null; designs = []; }
  changed();
}

export function teamLinkOf(projectId: string): TeamLink | null {
  return links.get(projectId) ?? null;
}

/** A team design someone else shared: never listed or sent as this person's own. */
export function isTeamCopy(projectId: string): boolean {
  const link = links.get(projectId);
  return link !== undefined && link.ownerId !== account;
}

/** Whether changes to this project are kept only on this device: a viewer's, an ended licence's, or one no longer shared. */
export function isViewOnly(link: TeamLink | null): boolean {
  if (link === null || link.ownerId === account) return false;
  return link.lost === true || !link.active || !canEditTeamDesign(link.role, false);
}

export async function setTeamLink(projectId: string, link: TeamLink): Promise<void> {
  if (account === null) return;
  links = new Map(links).set(projectId, link);
  changed();
  await writeTeamLink(account, projectId, link);
}

export async function dropTeamLink(projectId: string): Promise<void> {
  if (account === null || !links.has(projectId)) return;
  const next = new Map(links);
  next.delete(projectId);
  links = next;
  changed();
  await forgetTeamLink(account, projectId);
}

/**
 * The server's answer, applied: each shared design's link is brought up to
 * date, and a design this device knew as shared that is not any more is
 * marked lost. Returns the ids lost, so the caller can tidy them away.
 */
export async function applyTeamAnswer(answer: TeamDesignsAnswer): Promise<string[]> {
  team = answer.team;
  designs = answer.designs;
  const lost: string[] = [];
  if (account !== null) {
    const shared = new Map(answer.designs.map((d) => [d.projectId, d]));
    for (const [projectId, link] of links) {
      const design = shared.get(projectId);
      if (design !== undefined && design.ownerId === link.ownerId) continue;
      if (link.ownerId === account) await dropTeamLink(projectId);
      else if (link.lost !== true) { lost.push(projectId); await setTeamLink(projectId, { ...link, lost: true }); }
    }
    for (const design of answer.designs) {
      const known = links.get(design.projectId);
      // Only designs this device has opened, and the sharer's own: the rest have nothing here yet.
      if (known === undefined && design.ownerId !== account) continue;
      if (answer.team === null) continue;
      const next: TeamLink = { ownerId: design.ownerId, ownerName: design.ownerName, role: answer.team.role, active: answer.team.active, endsAt: answer.team.endsAt };
      if (known === undefined || known.role !== next.role || known.active !== next.active || known.lost === true || known.ownerName !== next.ownerName) {
        await setTeamLink(design.projectId, next);
      }
    }
  }
  changed();
  return lost;
}

/** The link a design from the list gets when it is opened. */
export function linkFor(design: Pick<TeamDesignSummary, 'ownerId' | 'ownerName'>): TeamLink | null {
  if (team === null) return null;
  return { ownerId: design.ownerId, ownerName: design.ownerName, role: team.role, active: team.active, endsAt: team.endsAt };
}

const snapshot = (): number => revision;

/** Re-renders when any link or the team changes. */
export function useTeamRevision(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function useTeamLink(projectId: string): TeamLink | null {
  useTeamRevision();
  return teamLinkOf(projectId);
}

export function useTeam(): { readonly team: TeamState; readonly designs: readonly TeamDesignSummary[]; readonly account: string | null } {
  useTeamRevision();
  return { team, designs, account };
}

export function teamDesignSummary(projectId: string): TeamDesignSummary | null {
  return designs.find((d) => d.projectId === projectId) ?? null;
}

export function currentTeam(): TeamState {
  return team;
}
