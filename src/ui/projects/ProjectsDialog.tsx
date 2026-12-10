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
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The row asking "delete this?" — deleting is permanent, so it asks first. */
  const [confirming, setConfirming] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setEntries(await listProjects());
    } catch (caught) {
      console.error('Could not read the project list.', caught);
      setError('Could not read your saved projects.');
    }
  }, []);

  // Read on open, in a task of its own: the list is external state and the
  // effect's job is to go and fetch it, not to set anything on the way past.
  useEffect(() => {
    void (async () => { await refresh(); })();
  }, [refresh]);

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
            <p className="ui-dialog-note">Saved on this device as you work. Open one, copy it or delete it.</p>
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

        {entries === null && <p className="ui-empty">Reading…</p>}

        {entries?.length === 0 && (
          <p className="ui-empty">
            Nothing saved yet. Your work is saved automatically as you edit.
          </p>
        )}

        <ul className="flex flex-col gap-2">
          {entries?.map((stored) => {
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
                      aria-label={`Yes, delete ${name}`}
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
        </ul>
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
