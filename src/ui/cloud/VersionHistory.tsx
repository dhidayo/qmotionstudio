import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { cloudApi, isOffline, teamDesignApi } from '@/cloud/api';
import type { CloudVersionSummary } from '@/cloud/rules';
import { cloudAccount, flushCloud, storePulled } from '@/cloud/sync';
import { isViewOnly, useTeamLink } from '@/cloud/teamLinks';
import { referencedMedia } from '@/document/select/media';
import { restoreMedia } from '@/persist/media';
import { writeLastOpened } from '@/persist/db';
import { useEditor } from '@/state/store';
import { useMediaStore } from '@/ui/media/MediaProvider';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { useProjectActions } from '@/ui/projects/useProjectActions';

/**
 * Version history (D-195): the open project's versions in the account, newest
 * first, each with Restore. Restoring never overwrites anything: the chosen
 * version becomes a new current version, so the one it replaces stays in the
 * list. Opened from the project's menu, signed in.
 */

export const useVersionHistory = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => { set({ open }); },
}));

export function openVersionHistory(): void {
  useVersionHistory.getState().setOpen(true);
}

const KIND_WORDS: Readonly<Record<CloudVersionSummary['kind'], string>> = {
  save: 'Saved',
  conflict: 'Kept from another device',
  restore: 'Restored',
};

function when(at: number): string {
  return new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function VersionHistoryHost(): React.JSX.Element | null {
  const open = useVersionHistory((s) => s.open);
  const setOpen = useVersionHistory((s) => s.setOpen);
  return open ? <VersionHistory onClose={() => { setOpen(false); }} /> : null;
}

function VersionHistory({ onClose }: { onClose: () => void }): React.JSX.Element {
  const project = useEditor((s) => s.project);
  const openProject = useEditor((s) => s.openProject);
  const showToast = useEditor((s) => s.showToast);
  const media = useMediaStore();
  const { flush } = useProjectActions();
  const [versions, setVersions] = useState<readonly CloudVersionSummary[] | null>(null);
  const [kept, setKept] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box, { onEscape: onClose });

  const id = project.id;
  // A team design's versions are in its sharer's space (D-202), with who saved each.
  const link = useTeamLink(id);
  const account = cloudAccount();
  const theirs = link !== null && link.lost !== true && link.ownerId !== account;
  const api = theirs ? teamDesignApi(link.ownerId, id) : cloudApi;
  const space = theirs ? link.ownerId : account;
  const canRestore = !isViewOnly(link);
  useEffect(() => {
    const life = { alive: true };
    void (async () => {
      // What was just typed reaches the account first, so the list includes it.
      await flush();
      await flushCloud();
      const listed = await api.versions(id);
      if (!life.alive) return;
      if (listed.ok) { setVersions(listed.data.versions); setKept(listed.data.versionsKept); return; }
      setVersions([]);
      setNote(listed.status === 404
        ? 'This project has no versions in your account yet. They appear once it has been saved there.'
        : isOffline(listed) ? 'You’re offline. Version history needs a connection.' : 'Could not read this project’s versions.');
    })();
    return () => { life.alive = false; };
    // `api` is made from these; listing again for a new object each render would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, flush, theirs, link?.ownerId]);

  const restore = async (version: CloudVersionSummary): Promise<void> => {
    if (account === null || space === null) return;
    setBusy(version.version);
    try {
      const restored = await api.restore(id, version.version);
      if (!restored.ok) { setNote(isOffline(restored) ? 'You’re offline. Restoring needs a connection.' : restored.message !== '' ? restored.message : 'Could not restore that version. Try again.'); return; }
      const pulled = await storePulled(account, restored.data.document, restored.data.version, { api, space });
      if (typeof pulled === 'string') { setNote(pulled); return; }
      await restoreMedia(media, referencedMedia(pulled.project));
      await writeLastOpened(pulled.project.id);
      openProject(pulled.project);
      showToast(`Restored the version from ${when(version.createdAt)}. The one before is still in the history.`);
      onClose();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-labelledby="version-history-title"
      data-version-history
      className="scrim fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="glass ui-dialog flex max-h-full w-[480px] max-w-full flex-col">
        <div className="ui-dialog-head">
          <div className="min-w-0 flex-1">
            <h2 id="version-history-title" className="ui-dialog-title">Version history</h2>
            <p className="ui-dialog-note">
              “{project.name}” {link === null || link.lost === true ? 'in your account' : 'shared with your team'}.{kept !== null && ` The newest ${String(kept)} versions are kept.`}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close version history" className="ui-btn ui-btn--secondary pointer-coarse:ui-close">
            Done
          </button>
        </div>
        <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {versions === null && <p className="ui-empty" role="status">Reading…</p>}
          {note !== null && <p role="status" className="ui-empty">{note}</p>}
          <ol className="flex flex-col gap-2">
            {versions?.map((version) => (
              <li key={version.version} data-version={version.version} className={`ui-row flex items-center gap-3 px-3 py-2.5 ${version.current ? 'bg-accent-soft' : ''}`}>
                <div className="min-w-0 flex-1">
                  <p className="m-0 truncate text-[13px] font-medium">{when(version.createdAt)}</p>
                  <p className="tabular m-0 mt-0.5 text-[11px] text-ink-muted">
                    {version.current ? 'Current · ' : ''}{KIND_WORDS[version.kind]}
                    {link !== null && link.lost !== true && version.savedByName !== null && version.savedByName !== undefined && (
                      <span data-version-saved-by> by {version.savedBy === account ? 'you' : version.savedByName}</span>
                    )}
                    {' · '}{version.name}
                  </p>
                </div>
                {!version.current && canRestore && (
                  <button
                    type="button"
                    onClick={() => { void restore(version); }}
                    disabled={busy !== null}
                    aria-label={`Restore the version from ${when(version.createdAt)}`}
                    className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
                  >
                    {busy === version.version ? 'Restoring…' : 'Restore'}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
