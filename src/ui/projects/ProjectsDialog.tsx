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
import { moveToBin, removableFromDevice, removeFromDevice, restoreFromBin } from '@/library/binActions';
import { readProject } from '@/persist/db';
import { saveForHome } from '@/ui/shell/goHome';

/** The Bin's page in the library (D-220). */
export const BIN_URL = '/designs?view=bin';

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
  /** Designs here that are safely in the account, so this device's copy can go (D-220). */
  const [removable, setRemovable] = useState<ReadonlySet<string>>(new Set());
  /** Team designs (D-202): the list shows once the team has been asked. */
  const { team, designs: teamDesigns } = useTeam();
  const [teamAsked, setTeamAsked] = useState(false);
  const [tab, setTab] = useState<'mine' | 'team'>(() => (teamLinkOf(current.id) !== null && isTeamCopy(current.id) ? 'team' : 'mine'));

  const refresh = useCallback(async (): Promise<void> => {
    let here: readonly StoredProject[] = [];
    try {
      here = await listProjects();
      setEntries(here);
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
    if (listed.ok) {
      setCloud(listed.data.projects);
      setCloudProblem(null);
      setRemovable(await removableFromDevice(here.map((e) => e.project.id), listed.data.projects).catch(() => new Set<string>()));
    }
    else setCloudProblem(listed.code === 'OFFLINE' || listed.code === 'UNREACHABLE'
      ? 'You’re offline. Designs in your account show here once you’re back online.'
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
      setError('Could not open that design from your account.');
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
      setError('Could not open that design.');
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

  /** Back from the Bin, and open again if it was open when it went (D-220). */
  const undoBin = async (id: string, name: string, reopen: boolean): Promise<void> => {
    const back = await restoreFromBin(id);
    if (!back.ok) { showToast(back.message, { sticky: true, urgent: true }); return; }
    if (reopen) {
      const stored = await readProject(id);
      const result = stored === null ? null : migrate({ ...stored.project, schemaVersion: stored.schemaVersion });
      if (result?.ok === true) {
        await restoreMedia(media, referencedMedia(result.project));
        await writeLastOpened(result.project.id);
        useEditor.getState().openProject(result.project);
      }
    }
    showToast(`“${name}” is back where it was.`);
    await refresh().catch(() => undefined);
  };

  /**
   * Moves a design to the Bin (D-220): nothing is deleted, so it does not ask
   * first; the notice offers Undo, and the Bin keeps it for 30 days.
   */
  const toBin = async (id: string, name: string, isCurrent: boolean): Promise<void> => {
    setBusy(id);
    try {
      // The latest of it goes with it, here and to the account.
      if (isCurrent) await flush();
      await flushCloud();
      const result = await moveToBin({ id, name });
      if (!result.ok) { setError(result.message); return; }
      if (isCurrent) openProject(starterProject(readWorkspace()));
      showToast(`Moved “${name}” to the Bin.${result.unshared === true ? ' It is no longer shared with your team.' : ''}`, {
        action: { label: 'Undo', run: () => { void undoBin(id, name, isCurrent); } },
      });
      await refresh();
    } catch (caught) {
      console.error('Could not move that design to the Bin.', caught);
      setError('Could not move that design to the Bin.');
    } finally {
      setBusy(null);
    }
  };

  /** Frees this device's space; the design stays in the account and in this list (D-220). */
  const removeHere = async (id: string, name: string): Promise<void> => {
    setBusy(id);
    try {
      const result = await removeFromDevice(id);
      if (!result.ok) { setError(result.message); return; }
      showToast(`Removed “${name}” from this device. It is still in your account.`);
      await refresh();
    } catch (caught) {
      console.error('Could not remove that design from this device.', caught);
      setError('Could not remove that design from this device.');
    } finally {
      setBusy(null);
    }
  };

  /** To the Bin's page, with the open design written first, as going Home does. */
  const openBin = (event: React.MouseEvent<HTMLAnchorElement>): void => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    void saveForHome().finally(() => { location.assign(BIN_URL); });
  };

  // Focus goes in, goes round inside, and comes back when it closes (D-169).
  const dialogBox = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogBox, { onEscape: onClose });

  return (
    <div
      ref={dialogBox}
      role="dialog"
      aria-modal="true"
      aria-label="All designs"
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
            <h2 className="ui-dialog-title">All designs</h2>
            <p className="ui-dialog-note">
              {account === null
                ? 'Saved on this device as you work. Open one, copy it or move it to the Bin.'
                : 'Saved on this device and to your account as you work, so they open on your other devices.'}
              {' '}
              <a href={BIN_URL} onClick={openBin} className="underline underline-offset-2" data-open-bin>
                Open the Bin
              </a>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close All designs"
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
          <div className="ui-seg mb-3" role="group" aria-label="Which designs">
            <button type="button" aria-pressed={tab === 'mine'} onClick={() => { setTab('mine'); }} className="ui-seg-opt px-3 py-1 text-[12px] pointer-coarse:min-h-11" data-projects-tab="mine">
              Your designs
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
                      aria-label="Design name"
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
                {removable.has(stored.project.id) && !isCurrent && (
                  <button
                    type="button"
                    aria-label={`Remove ${name} from this device`}
                    title="Frees space here. It stays in your account and opens again from there."
                    onClick={() => { void removeHere(stored.project.id, name); }}
                    disabled={busy !== null}
                    data-remove-from-device={stored.project.id}
                    className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
                  >
                    Remove from this device
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`Move ${name} to the Bin`}
                  // Nothing is deleted: the Bin keeps it for 30 days, and the notice offers Undo (D-220).
                  onClick={() => { void toBin(stored.project.id, name, isCurrent); }}
                  disabled={busy !== null}
                  data-move-to-bin={stored.project.id}
                  className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
                >
                  Move to Bin
                </button>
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
              <button
                type="button"
                aria-label={`Move ${summary.name} to the Bin`}
                onClick={() => { void toBin(summary.id, summary.name, false); }}
                disabled={busy !== null}
                data-move-to-bin={summary.id}
                className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
              >
                Move to Bin
              </button>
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
          No team designs yet. {role !== null && canEditTeamDesign(role, false) ? 'Share one of your designs from Your designs, and everyone on your team can open it.' : 'When someone on your team shares a design, it appears here.'}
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
 * Where a design is (D-195, D-215): "On this device only", or "In your
 * account" whether or not this device has it too. Words first, with a small
 * mark beside them; colour never carries it alone.
 */
function Where({ cloud, device }: { cloud: boolean; device: boolean }): React.JSX.Element {
  const words = cloud ? 'In your account' : 'On this device only';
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
