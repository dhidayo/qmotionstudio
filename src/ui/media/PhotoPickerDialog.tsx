import { LegalLinks } from '@/ui/shell/LegalLinks';
import { useCallback, useEffect, useRef } from 'react';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import * as actions from '@/document/actions';
import { useShallow } from 'zustand/react/shallow';
import { projectPhotos } from '@/document/select/media';
import { useEditor } from '@/state/store';
import { useOverlays, type PhotoTarget } from '@/ui/shell/overlays';
import { useMediaRevision, useMediaStore } from './MediaProvider';
import { readingLabel } from './uploadMessages';
import { PHOTO_ACCEPT_ATTRIBUTE, useUpload } from './useUpload';
import { useLayout } from '@/ui/shell/useLayout';
import { BottomSheet } from '@/ui/mobile/BottomSheet';
import { Icon } from '@/ui/mobile/Icon';
import { useCloudAccount } from '@/cloud/sync';

/**
 * "Replace photo" — choosing a different picture for what is on the canvas
 * (D-107).
 *
 * A way to bring in a new photograph, first and largest, and the person's own
 * photographs already in the editor. Picking one puts it straight in; a new upload goes in
 * as soon as it has decoded. Nothing leaves the device (§9).
 */
export function PhotoPickerDialog(): React.JSX.Element | null {
  const target = useOverlays((o) => o.photoPicker);
  if (!target) return null;
  return <Picker target={target} />;
}

function Picker({ target }: { target: PhotoTarget }): React.JSX.Element {
  const close = useOverlays((o) => o.openPhotoPicker);
  const store = useMediaStore();
  useMediaRevision();
  const dispatch = useEditor((s) => s.dispatch);
  const showToast = useEditor((s) => s.showToast);
  const fileInput = useRef<HTMLInputElement>(null);
  const cloud = useCloudAccount();

  const apply = useCallback((mediaId: string): void => {
    if (target.kind === 'slot') dispatch(actions.replacePhoto(target.index, mediaId));
    else if (target.kind === 'overlay') dispatch(actions.setOverlayMedia(target.id, mediaId));
    else if (target.kind === 'background') dispatch(actions.setBackgroundPicture(mediaId));
    else dispatch(actions.setLogoMedia(mediaId));
    showToast(target.kind === 'logo' ? 'Logo replaced.' : target.kind === 'background' ? 'Background changed.' : 'Photo replaced.');
    close(null);
  }, [target, dispatch, showToast, close]);

  const onAdded = useCallback((ids: string[]) => {
    const first = ids[0];
    if (first === undefined) return;
    // A new photograph stays in Your photos for later (D-147); a logo is not one.
    if (target.kind !== 'logo') dispatch(actions.addToLibrary([first]));
    apply(first);
  }, [apply, dispatch, target.kind]);
  // While this is open, a pasted picture replaces this one rather than being added (D-152).
  const { state: uploadState, addFiles } = useUpload(store, onAdded, { artboardLongestEdge: 1920, paste: true });

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); close(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [close]);

  /*
   * The person's own photographs only (point 6 of the phone review). The
   * samples are there so a new project has something to look at; offering
   * them as replacements put a wall of stock pictures between the person and
   * the one thing they came here to do, which is use their own.
   */
  const library = useEditor(useShallow((s) => projectPhotos(s.project)));
  const ids = library.filter((id) => store.has(id));
  const title = target.kind === 'logo' ? 'Replace the logo' : target.kind === 'background' ? 'Background picture' : 'Replace photo';
  const phone = useLayout() === 'phone';
  // Focus goes in, goes round inside, and comes back when it closes (D-169); on a phone the sheet does this.
  const dialogBox = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogBox, { active: !phone });

  const upload = (
    <>
      <button
        type="button"
        onClick={() => { fileInput.current?.click(); }}
        disabled={uploadState.busy}
        data-photo-upload
        // The shared drop look (D-178): ink on the sunk band, not the accent.
        className="ui-drop flex min-h-16 w-full items-center justify-center gap-2 py-5 text-[14px] font-semibold"
      >
        <span aria-hidden className="grid size-8 place-items-center rounded-full bg-panel text-[18px] leading-none shadow-sm">+</span>
        {uploadState.busy ? readingLabel(uploadState.progress) : phone ? 'Choose from your phone' : 'Upload a photo'}
      </button>
      <input
        ref={fileInput}
        type="file"
        accept={PHOTO_ACCEPT_ATTRIBUTE}
        hidden
        aria-label="Upload a photo"
        onChange={(e) => {
          void addFiles([...(e.target.files ?? [])].slice(0, 1));
          e.target.value = '';
        }}
      />
      <p className="mt-2 text-center text-[11.5px] text-ink-muted" data-privacy-notice>
        {cloud === null
          ? 'It stays on this device. Nothing is uploaded to a server. '
          : 'It is kept on this device and saved to your account, so it opens on your other devices. '}
        <LegalLinks only={['privacy']} />
      </p>
      {uploadState.error !== null && (
        <p className="mt-2 text-[12px] text-danger">{uploadState.error}</p>
      )}
    </>
  );

  const yours = ids.length > 0 && (
    <>
      <h3 className="ui-overline mb-2 mt-5">Or use one of your photos</h3>
      <div className={`grid gap-2.5 ${phone ? 'grid-cols-3' : 'grid-cols-4'}`}>
        {ids.map((id) => {
          const url = store.previewUrl(id);
          const entry = store.get(id);
          return (
            <button
              key={id}
              type="button"
              data-photo-choice={id}
              onClick={() => { apply(id); }}
              title={entry?.name ?? id}
              className="ui-card ui-card-ground aspect-square"
            >
              {url !== null && <img loading="lazy" decoding="async" src={url} alt={entry?.name ?? 'Photo'} className="size-full object-cover" />}
            </button>
          );
        })}
      </div>
    </>
  );

  if (phone) {
    return (
      <BottomSheet title={title} onClose={() => { close(null); }}>
        {upload}
        {yours}
      </BottomSheet>
    );
  }

  return (
    <div
      ref={dialogBox}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="scrim fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={(event) => { if (event.target === event.currentTarget) close(null); }}
    >
      {/* The shared window (D-178). */}
      <div className="glass ui-dialog flex max-h-[70vh] w-[480px] max-w-full flex-col">
        <div className="ui-dialog-head">
          <div className="min-w-0 flex-1">
            <h2 className="ui-dialog-title">{title}</h2>
            <p className="ui-dialog-note">A new picture from this computer, or one already in this project.</p>
          </div>
          <button
            type="button"
            onClick={() => { close(null); }}
            aria-label="Close"
            className="ui-iconbtn size-9 shrink-0 rounded-full bg-sunk pointer-coarse:ui-close"
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto">
          {upload}
          {yours}
        </div>
      </div>
    </div>
  );
}
