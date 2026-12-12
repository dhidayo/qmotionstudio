import { useCallback, useEffect, useRef, useState } from 'react';
import { decodeImage, UnsupportedImageError } from '@/media/image/decode';
import { decodeVideo, isVideoFile, UnsupportedVideoError, ACCEPTED_VIDEO_TYPES } from '@/media/video/decode';
import { decodeAudio, isAudioFile, UnsupportedAudioError, ACCEPTED_AUDIO_TYPES } from '@/media/audio/decode';
import type { MediaStore } from '@/media/store';
import { useEditor } from '@/state/store';
import { failureMessage, type UploadFailure, type UploadProgress } from './uploadMessages';
import { viewOnlyNow } from '@/ui/team/viewOnly';

/**
 * Photo upload (§8.1: drag/drop, paste and file picker all work; §9 for decode).
 *
 * Nothing leaves the device — files are decoded straight to bitmaps in memory.
 * Failures surface rather than disappearing (§16); a HEIC gets its own message
 * because it is the single most likely failure, iPhone photos being HEIC by
 * default.
 *
 * Photo pickers ask for `image/*`, not a list of types (D-165). When the list
 * names image/heic, an iPhone hands over the original HEIC, which then has to
 * be decoded here — slowly, or not at all, for several large photos on a
 * phone: "upload from library doesn't upload nor replace the sample photos …
 * Take photos works." With `image/*` the phone converts each photo to JPEG as
 * it hands it over, as it always did for the camera. A HEIC that still arrives
 * — dropped, pasted, or from a computer — is decoded as before (§9, D-011).
 */

/** Every photo picker's `accept` (D-165): see above. */
export const PHOTO_ACCEPT_ATTRIBUTE = 'image/*';

/** Custom media is Pro (§12); the picker that uses this is gated, not this list. */
export const VIDEO_ACCEPT_ATTRIBUTE = ACCEPTED_VIDEO_TYPES.join(',');

/** §10: MP3/M4A/WAV/OGG. Music is not gated. */
export const AUDIO_ACCEPT_ATTRIBUTE = [...ACCEPTED_AUDIO_TYPES, '.mp3', '.m4a', '.wav', '.ogg'].join(',');

export type UploadState = {
  readonly busy: boolean;
  /** How far through the files it is, while busy: "Reading 2 of 5…" (D-165). */
  readonly progress: UploadProgress | null;
  readonly error: string | null;
};

export const IDLE_UPLOAD: UploadState = { busy: false, progress: null, error: null };

let counter = 0;
function nextMediaId(): string {
  counter += 1;
  return `upload:${Date.now().toString(36)}:${counter}`;
}

/*
 * §8.1: paste works anywhere in the editor, not just over a drop zone — but it
 * goes to one place (D-152). Every upload used to listen for it, so one pasted
 * photo was added twice — by the button under the picture and again by the
 * Photos panel — and put on top as a layer, and in a video added to the
 * timeline as a clip too. Now only an upload that asks for paste listens, and
 * of those only the one opened last answers: the Replace photo dialog while it
 * is open, otherwise + Photos (D-162), whose upload is mounted once for the
 * whole editor (D-165).
 */
type PasteTarget = { current: (files: readonly File[]) => Promise<void> };
const pasteTargets: PasteTarget[] = [];

function onPaste(event: ClipboardEvent): void {
  const target = event.target;
  const typing =
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA'].includes(target.tagName));
  // Nothing is added to a team design this person cannot change (D-203).
  if (typing || viewOnlyNow()) return;

  const files = [...(event.clipboardData?.files ?? [])];
  const answer = pasteTargets[pasteTargets.length - 1];
  if (files.length === 0 || answer === undefined) return;
  event.preventDefault();
  void answer.current(files);
}

export function useUpload(
  store: MediaStore,
  onAdded: (mediaIds: string[]) => void,
  options: {
    artboardLongestEdge: number;
    /**
     * Accept video as well as stills.
     *
     * Off by default: the Photos tab takes photographs, and a video dropped
     * there would land in a photo slot that has no way to draw it. The overlay
     * panel turns it on (§9's custom media).
     */
    video?: boolean;
    /** Accept music (§10). + Sound's "Upload your own sound or music" turns this on (D-163). */
    audio?: boolean;
    /** Take pasted pictures too — + Photos and Replace photo only (D-152, D-162). */
    paste?: boolean;
  },
): {
  state: UploadState;
  addFiles: (files: readonly File[]) => Promise<void>;
  clearError: () => void;
} {
  const [state, setState] = useState<UploadState>(IDLE_UPLOAD);

  const addFiles = useCallback(
    async (files: readonly File[]) => {
      const wantsVideo = options.video === true;
      const wantsAudio = options.audio === true;

      /*
       * An audio picker takes audio only. Letting it also accept images would
       * mean a drop that silently lands a photograph in the media store with
       * nothing referencing it.
       */
      const usable = wantsAudio
        ? files.filter((f) => isAudioFile(f))
        : files.filter(
            (f) =>
              f.type.startsWith('image/') ||
              /\.(hei[cf])$/i.test(f.name) ||
              (wantsVideo && isVideoFile(f)),
          );

      if (usable.length === 0) {
        setState({
          busy: false,
          progress: null,
          error: wantsAudio
            ? 'No audio in that drop.'
            : wantsVideo ? 'No images or video in that drop.' : 'No images in that drop.',
        });
        return;
      }

      const total = usable.length;
      const added: string[] = [];
      const failures: UploadFailure[] = [];

      for (const [done, file] of usable.entries()) {
        setState({ busy: true, progress: { done, total }, error: null });
        const id = nextMediaId();
        try {
          const entry = wantsAudio
            ? await decodeAudio(file, { id, name: file.name })
            : wantsVideo && isVideoFile(file)
              ? await decodeVideo(file, { id, name: file.name })
              : await decodeImage(file, {
                  id,
                  name: file.name,
                  artboardLongestEdge: options.artboardLongestEdge,
                  // Kept at the preview's size; exports decode the file again (D-171).
                  use: 'preview',
                });
          store.set(entry);
          added.push(id);
        } catch (error) {
          failures.push({
            name: file.name,
            reason:
              error instanceof UnsupportedImageError ||
              error instanceof UnsupportedVideoError ||
              error instanceof UnsupportedAudioError
                ? error.message
                : `Could not read "${file.name}".`,
          });
        }
      }

      if (added.length > 0) onAdded(added);
      /*
       * A failure is said in a toast as well as beside the button (D-165): on a
       * phone the panel that started the upload may have closed by now, and a
       * photo that silently never arrives reads as the app not working. It
       * comes after `onAdded`'s own toast, so it says what was added too.
       */
      const problem = failureMessage(
        added.length,
        failures,
        wantsAudio || wantsVideo ? { one: 'file', many: 'files' } : undefined,
      );
      if (problem !== null) useEditor.getState().showToast(problem);
      setState({ busy: false, progress: null, error: problem });
    },
    [store, onAdded, options.artboardLongestEdge, options.video, options.audio],
  );

  const clearError = useCallback(() => { setState((s) => ({ ...s, error: null })); }, []);

  // Registered once per mount, so the latest `addFiles` answers without
  // moving this upload's place in the queue.
  const latest = useRef<PasteTarget['current']>(addFiles);
  useEffect(() => { latest.current = addFiles; }, [addFiles]);
  const paste = options.paste === true;
  useEffect(() => {
    if (!paste) return undefined;
    if (pasteTargets.length === 0) addEventListener('paste', onPaste);
    pasteTargets.push(latest);
    return () => {
      const index = pasteTargets.indexOf(latest);
      if (index >= 0) pasteTargets.splice(index, 1);
      if (pasteTargets.length === 0) removeEventListener('paste', onPaste);
    };
  }, [paste]);

  return { state, addFiles, clearError };
}
