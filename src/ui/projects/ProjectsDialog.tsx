import { useCallback, useEffect, useRef, useState } from 'react';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { starterProject } from '@/state/starter';
import { readWorkspace } from '@/state/workspace';
import { migrate } from '@/document/migrate';
import { referencedMedia } from '@/document/select/media';
import * as actions from '@/document/actions';
import {
  deleteProject, listProjects, writeLastOpened, type StoredProject,
} from '@/persist/db';
import { restoreMedia } from '@/persist/media';
import { useEditor } from '@/state/store';
import { useMediaStore } from '@/ui/media/MediaProvider';
import { MODE_COPY } from '@/ui/shell/modeLabels';
import { useProjectActions } from './useProjectActions';
import { cloudApi } from '@/cloud/api';
import type { CloudProjectSummary } from '@/cloud/rules';
import { accountIsNewer, cloudAccount, flushCloud, pullProject, pullTeamDesign, useCloudAccount } from '@/cloud/sync';
import { teamApi } from '@/cloud/teamApi';
import { canEditTeamDesign, canUnshare, type TeamDesignSummary } from '@/cloud/teamDesigns';
import { applyTeamAnswer, isTeamCopy, linkFor, teamLinkOf, useTeam } from '@/cloud/teamLinks';
import { ROLE_LABELS } from '@/orders/teamRoles';

/**
 * §13's project list: "on load, with rename, duplicate and delete".
 *
 * A dialog rather than a separate screen. The editor is the application, and
 * sending someone to a gallery to get back into their work adds a step to the
 * thing they do most often — opening the project they were just in, which
 * autosave already does for them.
 *
 * Everything here is read from disk each time it opens rather than mirrored in
 * React state. The list is small, it is only looked at occasionally, and a
 * cached copy would be one more thing that can disagree with what is actually
 * saved.
 */
export function ProjectsDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const current = useEditor((s) => s.project);
  const openProject = useEditor((s) => s.openProject);
  const dispatch = useEditor((s) => s.dispatch);
  const media = useMediaStore();

  const showToast = useEditor((s) => s.showToast);
  const { flush, makeCopy, startNew } = useProjectActions();

  const [entries, setEntries] = useState<readonly StoredProject[] | null>(null);
  /** The account's projects (D-195), signed in; null while asked or signed out. */
  const [cloud, setCloud] = useState<readonly CloudProjectSummary[] | null>(null);
  const [cloudProblem, setCloudProblem] = useState<string | null>(null);
  const account = useCloudAccount();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The row asking "delete this?" — deleting is permanent, so it asks first. */
  const [confirming, setConfirming] = useState<string | null>(null);
  /** Team designs (D-202): the list shows once the team has been asked. */
  const { team, designs: teamDesigns } = useTeam();
  const [teamAsked, setTeamAsked] = useState(false);
  const [tab, setTab] = useState<'mine' | 'team'>(() => (teamLinkOf(current.id) !== null && isTeamCopy(current.id) ? 'team' : 'mine'));

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setEntries(await listProjects());
    } catch (caught) {
      console.error('Could not read the project list.', caught);
      setError('Could not read your saved projects.');
    }
    if (cloudAccount() === null) { setCloud(null); return; }
    const [listed, shared] = await Promise.all([cloudApi.projects(), teamApi.designs()]);
    if (shared.ok) {
      // Designs no longer shared with this person leave this device, unless one is open now.
      const lost = await applyTeamAnswer(shared.data);
      for (const id of lost) if (id !== useEditor.getState().project.id) await deleteProject(id).catch(() => undefined);
    }
    setTeamAsked(true);
    if (listed.ok) { setCloud(listed.data.projects); setCloudProblem(null); }
    else setCloudProblem(listed.code === 'OFFLINE' || listed.code === 'UNREACHABLE'
      ? 'You’re offline. Projects in your account show here once you’re back online.'
      : listed.code === 'CLOUD_UNAVAILABLE' ? null : 'Could not list the projects in your account.');
  }, []);

  // Read on open, in a task of its own: the list is external state and the
  // effect's job is to go and fetch it, not to set anything on the way past.
  useEffect(() => {
    void (async () => { await refresh(); })();
  }, [refresh, account]);

  const inCloud = new Map((cloud ?? []).map((c) => [c.id, c]));
  // Team designs others shared are listed under Team designs only (D-202).
  const mine = (entries ?? []).filter((e) => !isTeamCopy(e.project.id));
  const localIds = new Set((entries ?? []).map((e) => e.project.id));
  const cloudOnly = (cloud ?? []).filter((c) => !localIds.has(c.id));
  const sharedIds = new Set(teamDesigns.filter((d) => d.ownerId === account).map((d) => d.projectId));
  const canShare = team !== null && canEditTeamDesign(team.role, false) && team.active;
  const showTeam = account !== null && (team !== null || teamDesigns.length > 0);

  /** Shares one of the person's own projects with their team, or stops (D-202). */
  const toggleShare = async (id: string, name: string, shared: boolean): Promise<void> => {
    if (account === null) return;
    setBusy(id);
    try {
      if (!shared) await flushCloud();
      const result = shared ? await teamApi.unshare(account, id) : await teamApi.share(id);
      if (!result.ok) { setError(result.message !== '' ? result.message : 'Could not change sharing. Try again.'); return; }
      showToast(shared ? `“${name}” is no longer shared with your team.` : `“${name}” is shared with your team.`);
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  /** Opens a team design from its sharer's space, always as it is there now (D-202). */
  const openTeamDesign = async (design: TeamDesignSummary): Promise<void> => {
    const link = linkFor(design);
    if (link === null) return;
    setBusy(design.projectId);
    try {
      await flush();
      await flushCloud();
      const pulled = await pullTeamDesign(design.ownerId, design.projectId, link);
      if (typeof pulled === 'string') { setError(pulled); return; }
      await restoreMedia(media, referencedMedia(pulled.project));
      await writeLastOpened(pulled.project.id);
      openProject(pulled.project);
      showToast(`Opened “${pulled.project.name}”, shared by ${design.ownerId === account ? 'you' : design.ownerName}.`);
      onClose();
    } catch (caught) {
      console.error('Could not open that team design.', caught);
      setError('Could not open that team design.');
    } finally {
      setBusy(null);
    }
  };

  /** Opens a project that is only in the account: it comes down to this device first (D-195). */
  const openFromAccount = async (summary: CloudProjectSummary): Promise<void> => {
    setBusy(summary.id);
    try {
      await flush();
      await flushCloud();
      const pulled = await pullProject(summary.id);
      if (typeof pulled === 'string') { setError(pulled); return; }
      await restoreMedia(media, referencedMedia(pulled.project));
      await writeLastOpened(pulled.project.id);
      openProject(pulled.project);
      showToast(pulled.missing > 0
        ? `Opened “${pulled.project.name}”. ${String(pulled.missing)} file${pulled.missing === 1 ? '' : 's'} could not be downloaded.`
        : `Opened “${pulled.project.name}” from your account.`);
      onClose();
    } catch (caught) {
      console.error('Could not open that project from the account.', caught);
      setError('Could not open that project from your account.');
    } finally {
      setBusy(null);
    }
  };

  /** Opens a stored project, media first so it does not appear half-drawn. */
  const open = async (stored: StoredProject): Promise<void> => {
    if (stored.project.id === current.id) {
      onClose();
      return;
    }
    setBusy(stored.project.id);
    try {
      // Leaving a document is the moment to write it (useProjectActions).
      await flush();
      const remote = inCloud.get(stored.project.id);
      if (remote !== undefined && await accountIsNewer(remote.id, remote.currentVersion)) {
        // Changed on another device since this one last had it, and not here since: the account's is newer.
        setBusy(null);
        await openFromAccount(remote);
        return;
      }
      const result = migrate({ ...stored.project, schemaVersion: stored.schemaVersion });
      if (!result.ok) {
        setError(result.reason);
        return;
      }
      await restoreMedia(media, referencedMedia(result.project));
      await writeLastOpened(result.project.id);
      openProject(result.project);
      showToast(`Opened “${result.project.name}”.`);
      onClose();
    } catch (caught) {
      console.error('Could not open that project.', caught);
      setError('Could not open that project.');
    } finally {
      setBusy(null);
    }
  };

  /**
   * A copy saved alongside the original; you stay where you are and the copy
   * appears in the list. "Save as" in the project menu is the one that opens it.
   */
  const copy = async (stored: StoredProject, isCurrent: boolean): Promise<void> => {
    setBusy(stored.project.id);
    try {
      // The open project is copied as it is on screen, not as last autosaved.
      await makeCopy(isCurrent ? current : stored.project);
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const remove = async (stored: StoredProject): Promise<void> => {
    setBusy(stored.project.id);
    try {
      await deleteProject(stored.project.id);
      // Kept in the account too (D-195): deleted there as well, as the question said.
      if (inCloud.has(stored.project.id)) {
        const gone = await cloudApi.remove(stored.project.id);
        if (!gone.ok && gone.status !== 404) showToast('Deleted from this device. It is still in your account; try again when you’re online.');
      }
      /*
       * Media is deliberately left alone.
       *
       * Blobs are shared between projects (§5's ids), so deleting one
       * project's photographs could empty another's. Reclaiming them needs to
       * ask every remaining project what it still refers to, which belongs in
       * a sweep rather than in a button someone pressed by mistake.
       */
      if (stored.project.id === current.id) openProject(starterProject(readWorkspace()));
      showToast(`Deleted “${stored.project.name}”.`);
      setConfirming(null);
      await refresh();
    } catch (caught) {
      console.error('Could not delete that project.', caught);
      setError('Could not delete that project.');
    } finally {
      setBusy(null);
    }
  };

  const removeFromAccount = async (summary: CloudProjectSummary): Promise<void> => {
    setBusy(summary.id);
    try {
      const gone = await cloudApi.remove(summary.id);
      if (!gone.ok && gone.status !== 404) { setError('Could not delete that project from your account.'); return; }
      showToast(`Deleted “${summary.name}” from your account.`);
      setConfirming(null);
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  // Focus goes in, goes round inside, and comes back when it closes (D-169).
  const dialogBox = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogBox, { onEscape: onClose });

  return (
    <div
      ref={dialogBox}
      role="dialog"
      aria-modal="true"
      aria-label="Switch project"
      className="scrim fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      {/*
        * The shared window (D-178): the title and one line, Done at the top
        * right; the list; then the two ways to start, the secondary first and
        * the ink primary last.
        */}
      {/* As tall as the dimmed screen inside its margin, which stands above the on-screen keyboard (D-193). */}
      <div className="glass ui-dialog flex max-h-full w-[580px] max-w-full flex-col">
        <div className="ui-dialog-head">
          <div className="min-w-0 flex-1">
            <h2 className="ui-dialog-title">Your projects</h2>
            <p className="ui-dialog-note">
              {account === null
                ? 'Saved on this device as you work. Open one, copy it or delete it.'
                : 'Saved on this device and to your account as you work, so they open on your other devices.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close projects"
            className="ui-btn ui-btn--secondary pointer-coarse:ui-close"
          >
            Done
          </button>
        </div>

        <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {error !== null && (
          <p role="alert" className="mb-3 text-[12px] text-danger">
            {error}
          </p>
        )}

        {cloudProblem !== null && <p role="status" className="mb-3 text-[12px] text-ink-muted">{cloudProblem}</p>}

        {/* Your own projects, or the designs shared with your team (D-202). */}
        {showTeam && (
          <div className="ui-seg mb-3" role="group" aria-label="Which projects">
            <button type="button" aria-pressed={tab === 'mine'} onClick={() => { setTab('mine'); }} className="ui-seg-opt px-3 py-1 text-[12px] pointer-coarse:min-h-11" data-projects-tab="mine">
              Your projects
            </button>
            <button type="button" aria-pressed={tab === 'team'} onClick={() => { setTab('team'); }} className="ui-seg-opt px-3 py-1 text-[12px] pointer-coarse:min-h-11" data-projects-tab="team">
              Team designs{teamDesigns.length > 0 ? ` (${String(teamDesigns.length)})` : ''}
            </button>
          </div>
        )}

        {tab === 'team' && showTeam && (
          <TeamDesignList
            designs={teamDesigns}
            asked={teamAsked}
            account={account}
            role={team?.role ?? null}
            active={team?.active ?? false}
            busy={busy}
            currentId={current.id}
            onOpen={(design) => { void openTeamDesign(design); }}
            onUnshare={(design) => {
              if (design.ownerId === account) { void toggleShare(design.projectId, design.name, true); return; }
              setBusy(design.projectId);
              void teamApi.unshare(design.ownerId, design.projectId).then(async (result) => {
                if (!result.ok) setError(result.message !== '' ? result.message : 'Could not stop sharing that design.');
                else showToast(`“${design.name}” is no longer a team design. ${design.ownerName} keeps it.`);
                await refresh();
              }).finally(() => { setBusy(null); });
            }}
          />
        )}

        {tab === 'mine' && entries === null && <p className="ui-empty">Reading…</p>}

        {tab === 'mine' && mine.length === 0 && entries !== null && cloudOnly.length === 0 && (
          <p className="ui-empty">
            Nothing saved yet. Your work is saved automatically as you edit.
          </p>
        )}

        {tab === 'mine' && (
        <ul className="flex flex-col gap-2">
          {mine.map((stored) => {
            const isCurrent = stored.project.id === current.id;
            // The open project's name as it is now, not as last written: the
            // list is read from disk, and a rename typed a moment ago is not
            // there yet — the buttons would otherwise name a project that the
            // field beside them no longer shows.
            const name = isCurrent ? current.name : stored.project.name;
            return (
              <li
                key={stored.project.id}
                data-project={stored.project.id}
                className={`ui-row flex flex-wrap items-center gap-x-2 gap-y-2 px-3 py-2.5 ${isCurrent ? 'bg-accent-soft' : ''}`}
              >
                <div className="min-w-[160px] flex-1">
                  {isCurrent ? (
                    <input
                      aria-label="Project name"
                      value={current.name}
                      onChange={(event) => { dispatch(actions.renameProject(event.target.value)); }}
                      onBlur={() => { void refresh(); }}
                      className="ui-field w-full px-2 py-1 text-[13px] font-semibold"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => { void open(stored); }}
                      disabled={busy !== null}
                      className="block w-full truncate text-left text-[13px] font-medium hover:underline"
                    >
                      {stored.project.name}
                    </button>
                  )}
                  <p className="tabular mt-0.5 text-[11px] text-ink-muted">
                    {account !== null && <Where cloud={inCloud.has(stored.project.id)} device />}
                    {sharedIds.has(stored.project.id) && <span data-shared-with-team>Shared with your team · </span>}
                    {isCurrent && 'Open now · '}
                    {stored.project.scenes.length} {stored.project.scenes.length === 1 ? 'scene' : 'scenes'}
                    {' · '}
                    {when(stored.savedAt)}
                  </p>
                </div>

                {!isCurrent && (
                  <button
                    type="button"
                    onClick={() => { void open(stored); }}
                    disabled={busy !== null}
                    aria-label={`Open ${name}`}
                    className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
                  >
                    Open
                  </button>
                )}
                {(sharedIds.has(stored.project.id) || (canShare && inCloud.has(stored.project.id))) && (
                  <button
                    type="button"
                    aria-label={sharedIds.has(stored.project.id) ? `Stop sharing ${name} with your team` : `Share ${name} with your team`}
                    onClick={() => { void toggleShare(stored.project.id, name, sharedIds.has(stored.project.id)); }}
                    disabled={busy !== null}
                    data-share-project={stored.project.id}
                    className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
                  >
                    {sharedIds.has(stored.project.id) ? 'Stop sharing' : 'Share with team'}
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`Make a copy of ${name}`}
                  onClick={() => { void copy(stored, isCurrent); }}
                  disabled={busy !== null}
                  className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
                >
                  Make a copy
                </button>
                {confirming === stored.project.id ? (
                  <span className="flex items-center gap-1" role="group" aria-label={`Confirm deleting ${name}`}>
                    <button
                      type="button"
                      aria-label={inCloud.has(stored.project.id) ? `Yes, delete ${name} from this device and your account` : `Yes, delete ${name}`}
                      onClick={() => { void remove(stored); }}
                      disabled={busy !== null}
                      // Danger words on a hairline pill, never filled red (D-174).
                      className="ui-btn ui-btn--danger ui-btn--sm pointer-coarse:min-h-11"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => { setConfirming(null); }}
                      className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
                    >
                      Keep
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    aria-label={`Delete ${name}`}
                    /*
                     * Asks first. Deleting is permanent — there is no bin and
                     * undo does not reach across projects — and it sat one
                     * click from "Make a copy" with no second chance.
                     */
                    onClick={() => { setConfirming(stored.project.id); }}
                    disabled={busy !== null}
                    className="ui-btn ui-btn--danger ui-btn--sm pointer-coarse:min-h-11"
                  >
                    Delete
                  </button>
                )}
              </li>
            );
          })}
          {cloudOnly.map((summary) => (
            <li key={summary.id} data-project={summary.id} data-cloud-only className="ui-row flex flex-wrap items-center gap-x-2 gap-y-2 px-3 py-2.5">
              <div className="min-w-[160px] flex-1">
                <button
                  type="button"
                  onClick={() => { void openFromAccount(summary); }}
                  disabled={busy !== null}
                  className="block w-full truncate text-left text-[13px] font-medium hover:underline"
                >
                  {summary.name}
                </button>
                <p className="tabular mt-0.5 text-[11px] text-ink-muted">
                  <Where cloud device={false} />
                  {when(summary.updatedAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => { void openFromAccount(summary); }}
                disabled={busy !== null}
                aria-label={`Open ${summary.name} from your account`}
                className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
              >
                {busy === summary.id ? 'Downloading…' : 'Open'}
              </button>
              {confirming === summary.id ? (
                <span className="flex items-center gap-1" role="group" aria-label={`Confirm deleting ${summary.name}`}>
                  <button
                    type="button"
                    aria-label={`Yes, delete ${summary.name} from your account`}
                    onClick={() => { void removeFromAccount(summary); }}
                    disabled={busy !== null}
                    className="ui-btn ui-btn--danger ui-btn--sm pointer-coarse:min-h-11"
                  >
                    Delete
                  </button>
                  <button type="button" onClick={() => { setConfirming(null); }} className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11">
                    Keep
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  aria-label={`Delete ${summary.name} from your account`}
                  onClick={() => { setConfirming(summary.id); }}
                  disabled={busy !== null}
                  className="ui-btn ui-btn--danger ui-btn--sm pointer-coarse:min-h-11"
                >
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
        )}
        </div>

        <div className="ui-dialog-foot border-t border-edge px-5 py-3.5">
          <button
            type="button"
            onClick={() => { void startNew('blank').then(onClose); }}
            className="ui-btn ui-btn--secondary"
          >
            {MODE_COPY.motionAd.newProject}
          </button>
          <button
            type="button"
            onClick={() => { void startNew('template').then(onClose); }}
            className="ui-btn ui-btn--primary"
          >
            {MODE_COPY.showcase.newProject}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The designs shared with the person's team (D-202), most recently changed
 * first: who shared each, its open threads, and Open. The person who shared
 * one, the owner and admins can stop sharing it; the sharer keeps it.
 */
function TeamDesignList({ designs, asked, account, role, active, busy, currentId, onOpen, onUnshare }: {
  designs: readonly TeamDesignSummary[];
  asked: boolean;
  account: string | null;
  role: Parameters<typeof canUnshare>[0];
  active: boolean;
  busy: string | null;
  currentId: string;
  onOpen: (design: TeamDesignSummary) => void;
  onUnshare: (design: TeamDesignSummary) => void;
}): React.JSX.Element {
  if (!asked) return <p className="ui-empty" role="status">Reading…</p>;
  return (
    <>
      <p className="mb-3 text-[12px] text-ink-muted" data-team-role-note>
        {role === null ? 'You are not on a team.' : `You are ${role === 'admin' || role === 'owner' || role === 'editor' ? 'an' : 'a'} ${ROLE_LABELS[role].toLowerCase()} on your team. `}
        {role !== null && (!active
          ? 'Your team’s licence has ended, so team designs are read-only.'
          : canEditTeamDesign(role, false) ? 'You can change these designs and comment on them.' : 'You can open these designs and comment on them. Make a copy to change one.')}
      </p>
      {designs.length === 0 && (
        <p className="ui-empty" data-team-designs-empty>
          No team designs yet. {role !== null && canEditTeamDesign(role, false) ? 'Share one of your projects from Your projects, and everyone on your team can open it.' : 'When someone on your team shares a design, it appears here.'}
        </p>
      )}
      <ul className="flex flex-col gap-2" data-team-designs>
        {designs.map((design) => {
          const mine = design.ownerId === account;
          return (
            <li key={`${design.ownerId}.${design.projectId}`} data-team-design={design.name} className={`ui-row flex flex-wrap items-center gap-x-2 gap-y-2 px-3 py-2.5 ${design.projectId === currentId ? 'bg-accent-soft' : ''}`}>
              <div className="min-w-[160px] flex-1">
                <button
                  type="button"
                  onClick={() => { onOpen(design); }}
                  disabled={busy !== null}
                  className="block w-full truncate text-left text-[13px] font-medium hover:underline"
                >
                  {design.name}
                </button>
                <p className="tabular mt-0.5 text-[11px] text-ink-muted">
                  {mine ? 'Shared by you' : `Shared by ${design.ownerName}`}
                  {' · '}
                  {design.openThreads === 0 ? 'No open comments' : `${String(design.openThreads)} open ${design.openThreads === 1 ? 'thread' : 'threads'}`}
                  {' · '}
                  {when(design.updatedAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => { onOpen(design); }}
                disabled={busy !== null}
                aria-label={`Open ${design.name}, shared by ${mine ? 'you' : design.ownerName}`}
                className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
              >
                {busy === design.projectId ? 'Opening…' : 'Open'}
              </button>
              {canUnshare(role, mine) && (
                <button
                  type="button"
                  onClick={() => { onUnshare(design); }}
                  disabled={busy !== null}
                  aria-label={`Stop sharing ${design.name} with the team`}
                  className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
                >
                  Stop sharing
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

/**
 * Where a project is (D-195): on this device, in the account, or both. Words
 * first, with a small mark beside them; colour never carries it alone.
 */
function Where({ cloud, device }: { cloud: boolean; device: boolean }): React.JSX.Element {
  const words = cloud && device ? 'This device and your account' : cloud ? 'In your account' : 'On this device';
  return (
    <span data-where={cloud && device ? 'both' : cloud ? 'cloud' : 'device'} className="inline-flex items-center gap-1 align-middle">
      <svg aria-hidden width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        {cloud
          ? <path d="M7 18.5h10.2a4.3 4.3 0 0 0 .6-8.56A6 6 0 0 0 6.3 11.2 3.7 3.7 0 0 0 7 18.5Z" />
          : <><rect x="6" y="3" width="12" height="18" rx="2" /><path d="M11 18h2" /></>}
      </svg>
      {words}
      <span aria-hidden>&nbsp;·&nbsp;</span>
    </span>
  );
}

/** "3 minutes ago" beats a timestamp for a list you scan. */
function when(at: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(at).toLocaleDateString();
}
