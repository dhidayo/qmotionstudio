import { useCallback, useEffect, useRef, useState } from 'react';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { freshDesign } from '@/state/freshDesign';
import { migrate } from '@/document/migrate';
import { referencedMedia } from '@/document/select/media';
import * as actions from '@/document/actions';
import { deleteProject, listProjects, readProject, writeLastOpened, type StoredProject } from '@/persist/db';
import { restoreMedia } from '@/persist/media';
import { useEditor } from '@/state/store';
import { useMediaStore } from '@/ui/media/MediaProvider';
import { isApplePlatform, chord } from '@/ui/shell/platform';
import { openSwitcher } from '@/switcher/switcherState';
import { useProjectActions } from './useProjectActions';
import { cloudApi } from '@/cloud/api';
import type { CloudProjectSummary } from '@/cloud/rules';
import { cloudAccount, flushCloud, useCloudAccount } from '@/cloud/sync';
import { teamApi } from '@/cloud/teamApi';
import { refreshFolders } from '@/library/shareAgain';
import { canEditTeamDesign } from '@/cloud/teamDesigns';
import { applyTeamAnswer, isTeamCopy, useTeam } from '@/cloud/teamLinks';
import { moveToBin, removableFromDevice, removeFromDevice, restoreFromBin } from '@/library/binActions';
import { saveForHome } from '@/ui/shell/goHome';

/** The Bin's page in the library (D-220). */
export const BIN_URL = '/designs?view=bin';

/**
 * Manage designs (D-222): what is left of §13's project list ("on load, with
 * rename, duplicate and delete") once the quick switcher took over opening
 * and switching designs. Renaming the open design, a copy of any, sharing
 * one with the team or stopping, and moving one to the Bin (D-220), or
 * removing this device's copy of one safely in the account. Deleting for
 * good is the Bin's alone.
 * The team's shared designs are listed once, in the switcher and on Home, not
 * here as well; one of the person's own that is shared says so on its row.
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

  const showToast = useEditor((s) => s.showToast);
  const media = useMediaStore();
  const { flush, makeCopy } = useProjectActions();

  const [entries, setEntries] = useState<readonly StoredProject[] | null>(null);
  /** The account's projects (D-195), signed in; null while asked or signed out. */
  const [cloud, setCloud] = useState<readonly CloudProjectSummary[] | null>(null);
  const [cloudProblem, setCloudProblem] = useState<string | null>(null);
  const account = useCloudAccount();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Designs here that are safely in the account, so this device's copy can go (D-220). */
  const [removable, setRemovable] = useState<ReadonlySet<string>>(new Set());
  /** Which of the person's own designs are shared (D-202), from the team's one list. */
  const { team, designs: teamDesigns } = useTeam();

  const refresh = useCallback(async (): Promise<void> => {
    let here: readonly StoredProject[] = [];
    try {
      here = await listProjects();
      setEntries(here);
    } catch (caught) {
      console.error('Could not read the project list.', caught);
      setError('Could not read your saved designs.');
    }
    if (cloudAccount() === null) { setCloud(null); return; }
    const [listed, shared] = await Promise.all([cloudApi.projects(), teamApi.designs()]);
    if (shared.ok) {
      // Designs no longer shared with this person leave this device, unless one is open now.
      const lost = await applyTeamAnswer(shared.data);
      for (const id of lost) if (id !== useEditor.getState().project.id) await deleteProject(id).catch(() => undefined);
    }
    if (listed.ok) {
      setCloud(listed.data.projects);
      setCloudProblem(null);
      setRemovable(await removableFromDevice(here.map((e) => e.project.id), listed.data.projects).catch(() => new Set<string>()));
    }
    else setCloudProblem(listed.code === 'OFFLINE' || listed.code === 'UNREACHABLE'
      ? 'You’re offline. Designs in your account show here once you’re back online.'
      : listed.code === 'CLOUD_UNAVAILABLE' ? null : 'Could not list the designs in your account.');
  }, []);

  // Read on open, in a task of its own: the list is external state and the
  // effect's job is to go and fetch it, not to set anything on the way past.
  useEffect(() => {
    void (async () => { await refresh(); })();
  }, [refresh, account]);

  const inCloud = new Map((cloud ?? []).map((c) => [c.id, c]));
  // Team designs others shared are not the person's own: they are found in the switcher and on Home (D-222).
  const mine = (entries ?? []).filter((e) => !isTeamCopy(e.project.id));
  const localIds = new Set((entries ?? []).map((e) => e.project.id));
  const cloudOnly = (cloud ?? []).filter((c) => !localIds.has(c.id));
  const sharedIds = new Set(teamDesigns.filter((d) => d.ownerId === account).map((d) => d.projectId));
  const canShare = team !== null && canEditTeamDesign(team.role, false) && team.active;

  /** Shares one of the person's own projects with their team, or stops (D-202). */
  const toggleShare = async (id: string, name: string, shared: boolean): Promise<void> => {
    if (account === null) return;
    setBusy(id);
    try {
      if (!shared) await flushCloud();
      const result = shared ? await teamApi.unshare(account, id) : await teamApi.share(id);
      if (!result.ok) { setError(result.message !== '' ? result.message : 'Could not change sharing. Try again.'); return; }
      showToast(shared ? `“${name}” is no longer shared with your team.` : `“${name}” is shared with your team.`);
      void refreshFolders();
      await refresh();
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
      // A new video in its place, on a design picked at random and not saved until changed (D-234).
      if (isCurrent) openProject(await freshDesign('motionAd', useEditor.getState().project.aspect));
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
      aria-label="Manage designs"
      className="scrim fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      {/*
        * The shared window (D-178): the title and one line, Done at the top
        * right; the list; then the way to open a design, which is the switcher's.
        */}
      {/* As tall as the dimmed screen inside its margin, which stands above the on-screen keyboard (D-193). */}
      <div className="glass ui-dialog flex max-h-full w-[580px] max-w-full flex-col">
        <div className="ui-dialog-head">
          <div className="min-w-0 flex-1">
            <h2 className="ui-dialog-title">Manage designs</h2>
            <p className="ui-dialog-note">
              {account === null
                ? 'Saved on this device as you work. Rename, copy or move one to the Bin here.'
                : 'Saved on this device and to your account as you work. Rename, copy, share or move one to the Bin here.'}
              {' '}
              <a href={BIN_URL} onClick={openBin} className="underline underline-offset-2" data-open-bin>
                Open the Bin
              </a>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Manage designs"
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

        {entries === null && <p className="ui-empty">Reading…</p>}

        {mine.length === 0 && entries !== null && cloudOnly.length === 0 && (
          <p className="ui-empty">
            Nothing saved yet. Your work is saved automatically as you edit.
          </p>
        )}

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
                    <p className="truncate text-[13px] font-medium">{stored.project.name}</p>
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
                <p className="truncate text-[13px] font-medium">{summary.name}</p>
                <p className="tabular mt-0.5 text-[11px] text-ink-muted">
                  <Where cloud device={false} />
                  {when(summary.updatedAt)}
                </p>
              </div>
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
        </div>

        <div className="ui-dialog-foot border-t border-edge px-5 py-3.5">
          {/* Opening a design is the quick switcher's (D-222): this window gives way to it. */}
          <button
            type="button"
            onClick={() => { onClose(); openSwitcher(); }}
            className="ui-btn ui-btn--primary"
            data-manage-find
          >
            Find and open a design
            <span className="text-[11px] font-normal opacity-75 pointer-coarse:hidden">{chord('mod+K', isApplePlatform())}</span>
          </button>
        </div>
      </div>
    </div>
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
