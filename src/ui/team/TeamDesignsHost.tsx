import { useEffect, useRef } from 'react';
import { cloudAccount, flushCloud, pullTeamDesign, sendProject, useCloudAccount } from '@/cloud/sync';
import { teamApi } from '@/cloud/teamApi';
import { refreshFolders } from '@/library/shareAgain';
import { parseDesignLink } from '@/cloud/teamDesigns';
import { applyTeamAnswer, linkFor, loadTeamLinks } from '@/cloud/teamLinks';
import { referencedMedia } from '@/document/select/media';
import { deleteProject, writeLastOpened, writeProject } from '@/persist/db';
import { restoreMedia } from '@/persist/media';
import { SCHEMA_VERSION } from '@/document/types';
import { useEditor } from '@/state/store';
import { useMediaStore } from '@/ui/media/MediaProvider';
import { useComments } from '@/ui/comments/commentsState';
import { CommentsHost } from '@/ui/comments/CommentsPanel';

/**
 * Team designs in the studio (D-202), once the last project has reopened:
 *
 * - signed in, asks which designs are shared with the person's team, so the
 *   links on this device are right (a design no longer shared is taken off
 *   this device, unless it is open);
 * - opens the design and comment a mention's link names
 *   (`/studio?design=<owner>.<project>&comment=<id>`), then takes the
 *   address back to plain `/studio`;
 * - and draws the comments.
 */
export function TeamDesignsHost({ ready }: { ready: boolean }): React.JSX.Element {
  const account = useCloudAccount();
  const media = useMediaStore();
  const opened = useRef(false);

  useEffect(() => {
    if (!ready || account === null) return;
    const life = { alive: true };
    void (async () => {
      await loadTeamLinks(account);
      const answer = await teamApi.designs();
      if (!life.alive || !answer.ok) return;
      const lost = await applyTeamAnswer(answer.data);
      for (const id of lost) if (id !== useEditor.getState().project.id) await deleteProject(id).catch(() => undefined);
      if (opened.current) return;
      const asked = parseDesignLink(location.search);
      if (asked === null) return;
      opened.current = true;
      history.replaceState(history.state, '', '/studio');
      const design = answer.data.designs.find((d) => d.ownerId === asked.ownerId && d.projectId === asked.projectId);
      const link = design === undefined ? null : linkFor(design);
      const { showToast, openProject } = useEditor.getState();
      if (design === undefined || link === null) {
        showToast('That design is not shared with you, or no longer exists.', { sticky: true });
        return;
      }
      // What is on screen is written first, as any change of project does.
      const current = useEditor.getState().project;
      await writeProject({ schemaVersion: SCHEMA_VERSION, project: current }).catch(() => undefined);
      await flushCloud();
      // Always the current version, the sharer's own copy too: someone on the team may have saved it since this
      // device last had it. This device's own changes were sent just now, and a clash is kept in the version history.
      const pulled = await pullTeamDesign(design.ownerId, design.projectId, link);
      if (typeof pulled === 'string') { showToast(pulled, { sticky: true }); return; }
      await restoreMedia(media, referencedMedia(pulled.project));
      await writeLastOpened(pulled.project.id);
      openProject(pulled.project);
      useComments.getState().setOpen(true, asked.commentId);
    })();
    return () => { life.alive = false; };
  }, [ready, account, media]);

  // Signed out: nothing about a team is shown.
  useEffect(() => { if (account === null) void loadTeamLinks(null); }, [account]);

  return <CommentsHost />;
}

/** Shares the open project with the person's team, saving it to their account first (D-202). */
export async function shareOpenProject(): Promise<void> {
  const { project, showToast } = useEditor.getState();
  await writeProject({ schemaVersion: SCHEMA_VERSION, project }).catch(() => undefined);
  // Sent now, even if untouched since it opened: the server shares only what is in the account.
  const sent = await sendProject(project.id);
  if (sent === 'offline') { showToast('You’re offline. Share it once you’re back online.'); return; }
  const result = await teamApi.share(project.id);
  if (!result.ok) {
    showToast(result.code === 'NOT_FOUND' ? 'Save this design to your account first: wait a moment, then try again.' : result.message || 'Could not share this design. Try again.', { sticky: true });
    return;
  }
  const answer = await teamApi.designs();
  if (answer.ok) await applyTeamAnswer(answer.data);
  showToast(`“${project.name}” is shared with your team. Everyone on it can open it and comment.`);
  void refreshFolders();
}

/** Stops sharing the open project (the sharer, from the menu). */
export async function unshareOpenProject(ownerId: string): Promise<void> {
  const { project, showToast } = useEditor.getState();
  const result = await teamApi.unshare(ownerId, project.id);
  if (!result.ok) { showToast(result.message || 'Could not stop sharing. Try again.', { sticky: true }); return; }
  const answer = await teamApi.designs();
  if (answer.ok) await applyTeamAnswer(answer.data);
  // The sharer keeps it among their own designs; someone else's goes back to them alone (D-222).
  showToast(ownerId === cloudAccount()
    ? `“${project.name}” is no longer shared with your team. It stays in your designs.`
    : `“${project.name}” is no longer shared with your team. Whoever shared it keeps it.`);
  void refreshFolders();
}
