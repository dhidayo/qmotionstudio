import { useCallback, useEffect, useRef, useState } from 'react';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { starterProject } from '@/state/starter';
import { readWorkspace } from '@/state/workspace';
import * as actions from '@/document/actions';
import { deleteProject, listProjects, type StoredProject } from '@/persist/db';
import { useEditor } from '@/state/store';
import { isApplePlatform, chord } from '@/ui/shell/platform';
import { openSwitcher } from '@/switcher/switcherState';
import { useProjectActions } from './useProjectActions';
import { cloudApi } from '@/cloud/api';
import type { CloudProjectSummary } from '@/cloud/rules';
import { cloudAccount, flushCloud, useCloudAccount } from '@/cloud/sync';
import { teamApi } from '@/cloud/teamApi';
import { canEditTeamDesign } from '@/cloud/teamDesigns';
import { applyTeamAnswer, isTeamCopy, useTeam } from '@/cloud/teamLinks';

/**
 * Manage designs (D-222): what is left of §13's project list ("on load, with
 * rename, duplicate and delete") once the quick switcher took over opening
 * and switching designs. Renaming the open design, a copy of any, sharing
 * one with the team or stopping, and deleting, which have no other home yet.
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
  const { makeCopy } = useProjectActions();

  const [entries, setEntries] = useState<readonly StoredProject[] | null>(null);
  /** The account's projects (D-195), signed in; null while asked or signed out. */
  const [cloud, setCloud] = useState<readonly CloudProjectSummary[] | null>(null);
  const [cloudProblem, setCloudProblem] = useState<string | null>(null);
  const account = useCloudAccount();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The row asking "delete this?" — deleting is permanent, so it asks first. */
  const [confirming, setConfirming] = useState<string | null>(null);
  /** Which of the person's own designs are shared (D-202), from the team's one list. */
  const { team, designs: teamDesigns } = useTeam();

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setEntries(await listProjects());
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
    if (listed.ok) { setCloud(listed.data.projects); setCloudProblem(null); }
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
      setError('Could not delete that design.');
    } finally {
      setBusy(null);
    }
  };

  const removeFromAccount = async (summary: CloudProjectSummary): Promise<void> => {
    setBusy(summary.id);
    try {
      const gone = await cloudApi.remove(summary.id);
      if (!gone.ok && gone.status !== 404) { setError('Could not delete that design from your account.'); return; }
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
                ? 'Saved on this device as you work. Rename, copy or delete one here.'
                : 'Saved on this device and to your account as you work. Rename, copy, share or delete one here.'}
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
                <p className="truncate text-[13px] font-medium">{summary.name}</p>
                <p className="tabular mt-0.5 text-[11px] text-ink-muted">
                  <Where cloud device={false} />
                  {when(summary.updatedAt)}
                </p>
              </div>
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
