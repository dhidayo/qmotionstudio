import { useEffect, useId, useRef, useState } from 'react';
import { getAccountState } from '@/account/account';
import { cloudApi } from '@/cloud/api';
import { CONTINUE_LIMIT, mergeDesigns, type HomeDesign } from '@/home/designs';
import { readDevice, serverAccountId } from '@/home/deviceRead';
import { ago } from '@/home/time';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { newModeFor, savePending, targetHref, targetTakes, type DesignTarget } from './addToDesign';
import type { Attachment, AttachmentKind } from './attachmentRules';

/**
 * "Add to a design" (D-244): the person's recent designs, from this device
 * and the account as Home lists them, and New design. Picking one opens the
 * studio on it, which then adds the file (PendingAttachment).
 *
 * A video clip or a sound goes only in a video, so for those only video
 * designs are listed, and New design starts a video; a picture can go in any.
 */

type Listed = { readonly design: HomeDesign; readonly mode: 'showcase' | 'motionAd' | null };

async function recentDesigns(): Promise<readonly Listed[]> {
  const serverId = serverAccountId();
  const signedIn = getAccountState().status === 'signed-in';
  const [device, account] = await Promise.all([
    readDevice(serverId).catch(() => ({ list: [], teamCopies: new Set<string>(), synced: new Map<string, number>() })),
    serverId === null ? Promise.resolve(null) : cloudApi.projects().then((r) => (r.ok ? r.data.projects : null)).catch(() => null),
  ]);
  const merged = mergeDesigns({
    signedIn,
    device: device.list.filter((summary) => !device.teamCopies.has(summary.id)),
    account,
    synced: device.synced,
    shared: new Set(),
  });
  return merged.map((design) => ({ design, mode: design.summary?.mode ?? design.account?.mode ?? null }));
}

export default function AddToDesignDialog({ attachment, kind, onClose }: {
  readonly attachment: Attachment;
  readonly kind: AttachmentKind;
  readonly onClose: () => void;
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const bodyId = useId();
  useDialogFocus(box, { onEscape: onClose });
  const [designs, setDesigns] = useState<readonly Listed[] | null>(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let alive = true;
    void recentDesigns().then((list) => { if (alive) setDesigns(list); }, () => { if (alive) setDesigns([]); });
    return () => { alive = false; };
  }, []);

  const onlyVideo = kind !== 'image';
  const offered = (designs ?? []).filter((d) => targetTakes(kind, d.mode)).slice(0, CONTINUE_LIMIT);
  const now = Date.now();

  const pick = (target: DesignTarget): void => {
    const carried = savePending({ attachment: { id: attachment.id, name: attachment.name, type: attachment.type }, target, at: Date.now() });
    if (!carried) {
      setProblem('This browser could not carry the file to the studio. Save it, then add it from your device.');
      return;
    }
    location.assign(targetHref(target));
  };

  const newMode = newModeFor(kind);
  return (
    <div
      className="scrim fixed inset-0 z-[70] flex items-end justify-center p-0 sm:items-center sm:p-4"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-add-to-design-dialog
        className="glass ui-dialog ib-dialog max-h-[92vh] w-full max-w-[460px] overflow-y-auto rounded-t-2xl p-5 text-ink sm:rounded-2xl sm:p-6"
      >
        <h2 id={titleId} className="ui-dialog-title text-[18px]">Add to a design</h2>
        <p id={bodyId} className="mt-1.5 text-[14px] text-ink-muted">
          Pick where “{attachment.name}” goes. The studio opens the design and adds it; you can undo it there.
          {onlyVideo ? ' Video clips and sounds go in video designs, so only those are listed.' : ''}
        </p>
        <ul className="mt-4 flex flex-col gap-1.5" aria-busy={designs === null} data-add-to-design-list>
          <li>
            <button
              type="button"
              className="ui-btn ui-btn--secondary min-h-11 w-full justify-start"
              onClick={() => { pick({ kind: 'new', mode: newMode }); }}
              data-add-to-design-new
            >
              + New {newMode === 'motionAd' ? 'video' : 'image'} design
            </button>
          </li>
          {designs === null && <li className="py-2 text-[13px] text-ink-muted">Finding your designs…</li>}
          {designs !== null && offered.length === 0 && (
            <li className="py-2 text-[13px] text-ink-muted">
              {onlyVideo ? 'No video designs yet. Start a new one above.' : 'No designs yet. Start a new one above.'}
            </li>
          )}
          {offered.map(({ design, mode }) => (
            <li key={design.id}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-edge bg-panel px-3 py-2 text-left hover:bg-panel-alt"
                onClick={() => { pick({ kind: 'design', id: design.id }); }}
                data-add-to-design-pick={design.id}
              >
                <span className="min-w-0 truncate text-[14px] font-medium">{design.name}</span>
                <span className="shrink-0 text-[12px] text-ink-muted">
                  {mode === 'motionAd' ? 'Video' : mode === 'showcase' ? 'Image' : 'Design'} · {ago(design.at, now)}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[12px] text-danger" role="alert">{problem}</p>
        <div className="ui-dialog-foot mt-3">
          <button type="button" className="ui-btn ui-btn--secondary min-h-11" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
