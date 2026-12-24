import { useCallback, useEffect, useState } from 'react';
import { BIN_KEEP_DAYS } from '@/cloud/binRules';
import { ConfirmDialog } from '@/ui/shell/ConfirmDialog';
import {
  clearUnusedMedia, deleteForever, emptyBin, findUnusedMedia, listBin, restoreFromBin,
  type BinnedDesign, type UnusedMedia,
} from './binActions';
import { shareAgain } from './shareAgain';

/**
 * The Bin's page (D-220), at `/designs?view=bin` in the library: the
 * designs moved to the Bin, with how long each is kept, Restore, Delete
 * forever and Empty Bin, and a way to free this device's space by clearing
 * photos and videos no design uses (F23).
 *
 * Only deleting for good asks first. Every result is said in one polite
 * live region, so a screen reader hears it without losing its place, and
 * focus moves to the list's heading when the row it was on goes. Works on a
 * phone and a computer, light and dark, signed in or out; it never loads
 * the editor.
 */

/** "3.4 MB", "820 KB": the space a file or files take, in plain words. */
export function sizeWords(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${String(Math.round(bytes / 1_000))} KB`;
  return `${String(bytes)} bytes`;
}

/** Where the design is kept, as the rest of the app says it (D-215). */
function whereWords(design: BinnedDesign): string {
  if (design.inAccount && design.onDevice) return 'On this device and in your account';
  return design.inAccount ? 'In your account' : 'On this device only';
}

function keptWords(design: BinnedDesign): string {
  return design.daysLeft <= 1 ? 'Deleted for good within a day' : `Deleted for good in ${String(design.daysLeft)} days`;
}

/** A design's picture, as an object URL for as long as its row shows. */
function usePictureUrl(picture: BinnedDesign['picture']): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (picture === undefined) { setUrl(null); return undefined; }
    const made = URL.createObjectURL(new Blob([picture.bytes], { type: picture.type }));
    setUrl(made);
    return () => { URL.revokeObjectURL(made); };
  }, [picture]);
  return url;
}

type Asking =
  | { readonly kind: 'delete'; readonly design: BinnedDesign }
  | { readonly kind: 'empty' }
  | { readonly kind: 'clear'; readonly unused: UnusedMedia };

export default function BinView(): React.JSX.Element {
  const [designs, setDesigns] = useState<readonly BinnedDesign[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [unused, setUnused] = useState<UnusedMedia | null>(null);
  /** A restored design that was shared before it went to the Bin: offered, never done by itself. */
  const [reshare, setReshare] = useState<BinnedDesign | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setDesigns(await listBin());
    } catch (error) {
      console.error('Could not read the Bin.', error);
      setProblem('Could not read the Bin. Reload the page to try again.');
      setDesigns([]);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  /** Says what happened, and puts focus somewhere sensible when the row that had it is gone. */
  const tell = (words: string): void => {
    setSaid(words);
    setReshare(null);
    setProblem(null);
    requestAnimationFrame(() => {
      if (document.activeElement === document.body || document.activeElement === null) document.getElementById('bin-heading')?.focus();
    });
  };

  const restore = async (design: BinnedDesign): Promise<void> => {
    setBusy(design.id);
    try {
      const result = await restoreFromBin(design.id);
      if (!result.ok) { setProblem(result.message); return; }
      tell(`Restored “${design.name}”. It is back with your designs${result.wasShared === true ? ', no longer shared with your team' : ''}.`);
      if (result.wasShared === true) setReshare(design);
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const removeForGood = async (design: BinnedDesign): Promise<void> => {
    setAsking(null);
    setBusy(design.id);
    try {
      const result = await deleteForever(design.id);
      if (!result.ok) { setProblem(result.message); return; }
      tell(`Deleted “${design.name}” for good.`);
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const empty = async (): Promise<void> => {
    setAsking(null);
    setBusy('all');
    try {
      const result = await emptyBin();
      if (!result.ok) { setProblem(result.message); return; }
      tell('The Bin is empty. Those designs are deleted for good.');
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  const look = async (): Promise<void> => {
    setBusy('media');
    try {
      const found = await findUnusedMedia();
      setUnused(found);
      if (found.count === 0) tell('Nothing to clear: every photo and video on this device is used by a design.');
      else setAsking({ kind: 'clear', unused: found });
    } catch (error) {
      console.error('Could not look for unused files.', error);
      setProblem('Could not look through this device’s photos and videos. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const clear = async (): Promise<void> => {
    setAsking(null);
    setBusy('media');
    try {
      const cleared = await clearUnusedMedia();
      setUnused({ count: 0, bytes: 0 });
      tell(cleared.count === 0
        ? 'Nothing to clear.'
        : `Cleared ${String(cleared.count)} ${cleared.count === 1 ? 'photo or video' : 'photos and videos'}, freeing ${sizeWords(cleared.bytes)} on this device.`);
    } catch (error) {
      console.error('Could not clear unused files.', error);
      setProblem('Could not clear them. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const list = designs ?? [];

  return (
    <section aria-labelledby="bin-heading" className="mx-auto flex w-full max-w-[760px] flex-col gap-5 px-4 py-6 sm:px-6" data-bin-view>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="bin-heading" tabIndex={-1} className="text-[20px] font-semibold tracking-tight outline-none">Bin</h2>
          <p className="mt-1 max-w-[60ch] text-[13px] leading-relaxed text-ink-muted" data-bin-rule>
            Designs you move to the Bin stay here for {BIN_KEEP_DAYS} days, then they are deleted for good.
            Restore puts a design back where it was. Designs in the Bin still count towards your storage.
          </p>
        </div>
        {list.length > 0 && (
          <button
            type="button"
            onClick={() => { setAsking({ kind: 'empty' }); }}
            disabled={busy !== null}
            className="ui-btn ui-btn--danger pointer-coarse:min-h-11"
            data-empty-bin
          >
            Empty Bin
          </button>
        )}
      </div>

      {/* One polite region for every result; failures read out at once. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 empty:hidden">
        <p role="status" aria-live="polite" className="text-[13px] empty:hidden" data-bin-said>{said}</p>
        {reshare !== null && (
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
            disabled={busy !== null}
            data-bin-share-again
            onClick={() => {
              const design = reshare;
              setBusy(design.id);
              void shareAgain(design.id).then(({ words }) => { tell(words); }).finally(() => { setBusy(null); });
            }}
          >
            Share with the team again
          </button>
        )}
      </div>
      {problem !== null && <p role="alert" className="text-[13px] text-danger">{problem}</p>}

      {designs === null && <p className="ui-empty" role="status">Reading…</p>}
      {designs !== null && list.length === 0 && (
        <p className="ui-empty" data-bin-empty>The Bin is empty. Designs you move to the Bin appear here.</p>
      )}

      {list.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Designs in the Bin">
          {list.map((design) => (
            <BinRow
              key={design.id}
              design={design}
              busy={busy}
              onRestore={() => { void restore(design); }}
              onDelete={() => { setAsking({ kind: 'delete', design }); }}
            />
          ))}
        </ul>
      )}

      <div className="mt-2 border-t border-edge pt-5" data-free-space>
        <h3 className="text-[15px] font-semibold">Free up space on this device</h3>
        <p className="mt-1 max-w-[60ch] text-[13px] leading-relaxed text-ink-muted">
          Clear photos and videos that no design on this device uses, including designs in the Bin. Your designs and your account are not changed.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => { void look(); }} disabled={busy !== null} className="ui-btn ui-btn--secondary pointer-coarse:min-h-11" data-clear-unused>
            {busy === 'media' ? 'Looking…' : 'Clear unused photos and videos'}
          </button>
          {unused !== null && unused.count > 0 && asking === null && (
            <span className="text-[12px] text-ink-muted">{String(unused.count)} unused, {sizeWords(unused.bytes)}</span>
          )}
        </div>
      </div>

      {asking?.kind === 'delete' && (
        <ConfirmDialog
          title="Delete this design for good?"
          onCancel={() => { setAsking(null); }}
          testId="bin-delete-confirm"
          choices={[
            { label: 'Keep it', onSelect: () => { setAsking(null); } },
            { label: 'Delete forever', danger: true, onSelect: () => { void removeForGood(asking.design); } },
          ]}
        >
          “{asking.design.name}” will be deleted from {asking.design.inAccount ? 'this device and your account' : 'this device'}, with its versions. This cannot be undone.
        </ConfirmDialog>
      )}
      {asking?.kind === 'empty' && (
        <ConfirmDialog
          title="Empty the Bin?"
          onCancel={() => { setAsking(null); }}
          testId="bin-empty-confirm"
          choices={[
            { label: 'Keep them', onSelect: () => { setAsking(null); } },
            { label: 'Delete all forever', danger: true, onSelect: () => { void empty(); } },
          ]}
        >
          {list.length === 1 ? 'The design in the Bin' : `All ${String(list.length)} designs in the Bin`} will be deleted for good, here and in your account. This cannot be undone.
        </ConfirmDialog>
      )}
      {asking?.kind === 'clear' && (
        <ConfirmDialog
          title="Clear unused photos and videos?"
          onCancel={() => { setAsking(null); }}
          testId="bin-clear-confirm"
          choices={[
            { label: 'Keep them', onSelect: () => { setAsking(null); } },
            { label: `Clear ${sizeWords(asking.unused.bytes)}`, danger: true, onSelect: () => { void clear(); } },
          ]}
        >
          {String(asking.unused.count)} {asking.unused.count === 1 ? 'photo or video takes' : 'photos and videos take'} {sizeWords(asking.unused.bytes)} on this device and no design uses {asking.unused.count === 1 ? 'it' : 'them'}. Copies in your account are kept.
        </ConfirmDialog>
      )}
    </section>
  );
}

function BinRow({ design, busy, onRestore, onDelete }: {
  readonly design: BinnedDesign;
  readonly busy: string | null;
  readonly onRestore: () => void;
  readonly onDelete: () => void;
}): React.JSX.Element {
  const url = usePictureUrl(design.picture);
  return (
    <li className="ui-row flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" data-bin-design={design.id}>
      <div aria-hidden className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border border-edge bg-sunk text-[10px] text-ink-muted">
        {url !== null ? <img loading="lazy" decoding="async" src={url} alt="" className="size-full object-cover" /> : design.mode === 'motionAd' ? 'Video' : 'Image'}
      </div>
      <div className="min-w-[160px] flex-1">
        <p className="truncate text-[14px] font-medium">{design.name}</p>
        <p className="tabular mt-0.5 text-[12px] text-ink-muted">
          <span data-bin-days={design.daysLeft}>{keptWords(design)}</span>
          {' · '}
          {whereWords(design)}
          {design.wasShared && ' · No longer shared with your team'}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onRestore}
          disabled={busy !== null}
          aria-label={`Restore ${design.name}`}
          className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
        >
          {busy === design.id ? 'Working…' : 'Restore'}
        </button>
        <button
          type="button"
          onClick={onDelete}
          disabled={busy !== null}
          aria-label={`Delete ${design.name} forever`}
          className="ui-btn ui-btn--danger ui-btn--sm pointer-coarse:min-h-11"
        >
          Delete forever
        </button>
      </div>
    </li>
  );
}
