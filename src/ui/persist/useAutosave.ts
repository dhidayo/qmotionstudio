import { useEffect, useRef } from 'react';
import { SCHEMA_VERSION, type Project } from '@/document/types';
import { referencedMedia } from '@/document/select/media';
import type { MediaStore } from '@/media/store';
import { persistMedia } from '@/persist/media';
import { isBundledMediaId } from '@/media/sounds';
import { readStorageAskedAt, writeLastOpened, writeProject, writeStorageAskedAt } from '@/persist/db';
import { keepStorage } from '@/persist/keepStorage';
import { studioPictures, type PictureScheduler } from '@/persist/picture';
import { useEditor } from '@/state/store';
import { isUntouchedNew } from '@/document/untouched';
import type { SaveState } from './saveState';
import { mediaSaveFailureMessage, saveFailureMessage } from '@/ui/shell/failures';
import { cloudAfterPicture, cloudAfterSave } from '@/cloud/sync';

/**
 * §13's autosave: "Reloading the tab must not lose work."
 *
 * Debounced rather than written on every action. A slider drag produces an
 * action per pointer move, and a document is small but a write is not free —
 * saving each one would put an IndexedDB transaction on every frame of a drag,
 * competing with the render loop for exactly the wrong reason.
 *
 * Media is written separately and only once per blob (see `persistMedia`):
 * blobs are immutable and keyed by an id that is never reused, so rewriting
 * them on every edit would be megabytes of pointless traffic.
 */

const DEBOUNCE_MS = 700;

export type { SaveState };

export function useAutosave(project: Project, media: MediaStore, enabled: boolean): void {
  const setState = useEditor((s) => s.setSaveState);

  /** Media already on disk, so a save does not rewrite what it wrote before. */
  const known = useRef(new Set<string>());

  /**
   * The newest document, readable from a listener that must not re-subscribe.
   *
   * The flush below is attached once and has to save whatever is current when
   * it fires, not whatever was current when it was attached.
   */
  const latest = useRef({ project, media });
  useEffect(() => { latest.current = { project, media }; }, [project, media]);

  /** The design's picture for the list of designs (D-214), drawn after saves, throttled, and sent to the account (D-221). */
  const pictures = useRef<{ media: MediaStore; scheduler: PictureScheduler } | null>(null);
  const picturesFor = (store: MediaStore): PictureScheduler => {
    if (pictures.current?.media !== store) pictures.current = { media: store, scheduler: studioPictures(store, (id) => { void cloudAfterPicture(id); }) };
    return pictures.current.scheduler;
  };

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    const timer = setTimeout(() => {
      // A new design nobody has touched is not saved, here or to the account (D-234).
      if (isUntouchedNew(latest.current.project)) { setState('idle'); return; }
      setState('saving');
      void queued(() => save(latest.current.project, latest.current.media, known.current))
        .then(() => {
          askToKeep();
          if (!cancelled) setState('saved');
          saved();
          picturesFor(latest.current.media).saved(latest.current.project);
          // Signed in, the account gets it next (D-195); signed out, nothing happens.
          cloudAfterSave(latest.current.project, latest.current.media);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          // §16: never silently swallow. The shell shows this as "not saved",
          // which is the one thing the user must not be wrong about.
          console.error('Could not save the project.', error);
          setState('failed');
          tell(saveFailureMessage(error));
        });
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [project, media, enabled, setState]);

  /*
   * A new photograph is saved the moment it arrives, not after the debounce
   * (D-111).
   *
   * Adding photos and then reloading straight away is exactly what someone
   * checking "did it keep my pictures?" does — and a reload inside the
   * debounce, before a multi-megabyte write had finished, lost them. The
   * document is read from the store at that moment rather than from the
   * render that happens to be current: the upload has already put the photo
   * into it by the time this runs.
   */
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = media.subscribe(() => {
      // Bundled media is never written, so it never becomes known: without
      // this, every library sound arriving would start a save (D-156).
      const fresh = media.ids().some((id) => !known.current.has(id) && !isBundledMediaId(id));
      if (!fresh || timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        if (isUntouchedNew(useEditor.getState().project)) return;
        setState('saving');
        void queued(() => save(useEditor.getState().project, media, known.current))
          .then(() => {
            setState('saved');
            saved();
            askToKeep();
            picturesFor(media).saved(useEditor.getState().project);
            cloudAfterSave(useEditor.getState().project, media);
          })
          .catch((error: unknown) => {
            console.error('Could not save a new photograph.', error);
            setState('failed');
            tell(mediaSaveFailureMessage(error));
          });
      }, 0);
    });
    return () => {
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    };
  }, [media, enabled, setState]);

  /*
   * Save immediately when the page is being hidden or torn down.
   *
   * The debounce leaves a window — edit something and reload within it and the
   * edit is gone, which is precisely the promise §13 makes and precisely the
   * failure people never forgive. `visibilitychange` to hidden is the one
   * event browsers still run work for reliably; `pagehide` is the belt to it.
   *
   * Attached once and reading through a ref, because re-subscribing on every
   * keystroke would be its own kind of waste.
   */
  useEffect(() => {
    if (!enabled) return;

    const flush = (): void => {
      const { media: store } = latest.current;
      const open = useEditor.getState().project;
      if (isUntouchedNew(open)) return;
      void save(open, store, known.current)
        .then(() => {
          // The picture waiting is drawn now, while the page can still run it (D-214).
          const scheduler = picturesFor(store);
          scheduler.saved(open);
          scheduler.now();
        })
        .catch((error: unknown) => {
          console.error('Could not save the project as the page went away.', error);
        });
    };

    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') flush();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
    };
  }, [enabled]);
}

/**
 * Whether the person has been told the current run of failed saves (D-171).
 *
 * "Not saved" in the top bar says *that*; the notice says *why* and what to
 * do — "This device is out of storage…" — once per run of failures rather
 * than on every keystroke's retry, and again only after a save has worked.
 */
let toldOfFailure = false;

function tell(message: string): void {
  if (toldOfFailure) return;
  toldOfFailure = true;
  useEditor.getState().showToast(message, { sticky: true, urgent: true });
}

function saved(): void {
  toldOfFailure = false;
}

/**
 * Saves run one after another, never two at once: the debounce, a new photo
 * and the page going away can all ask for one within the same moment, and two
 * interleaved writes of the same blob are twice the work for the same result.
 */
let chain: Promise<void> = Promise.resolve();

function queued(run: () => Promise<void>): Promise<void> {
  const next = chain.then(run, run);
  chain = next.catch(() => undefined);
  return next;
}

/**
 * One write.
 *
 * The document first: it is small, it is what "losing work" actually means,
 * and it goes in one transaction. Blobs can take as long as they like
 * afterwards — a project that reopens with its photographs still arriving is a
 * far better failure than one that reopens with the wrong text.
 */
async function save(project: Project, media: MediaStore, known: Set<string>): Promise<void> {
  if (isUntouchedNew(project)) return;
  await writeProject({ schemaVersion: SCHEMA_VERSION, project });
  await writeLastOpened(project.id);
  await persistMedia(media, known);
}

/**
 * Drops media no project refers to any more.
 *
 * Run after a delete rather than on a timer: an orphaned photograph is only
 * orphaned once nothing can reach it, and the cheap way to know that is to ask
 * at the moment the last reference goes.
 */
export function reachableMedia(projects: readonly Project[]): ReadonlySet<string> {
  const reachable = new Set<string>();
  for (const project of projects) {
    for (const id of referencedMedia(project)) reachable.add(id);
  }
  return reachable;
}

/**
 * Asks the browser to keep this site's storage rather than clearing it under
 * pressure (D-095, D-214).
 *
 * Projects and photographs live only on this device. Without this request a
 * browser short of disk space may clear the site's data — and Safari clears
 * that of sites not visited for a week — which would delete every project
 * without warning: the worst thing this app can do.
 *
 * After a save actually succeeds, so it is tied to there being something
 * worth keeping, the request is made at the person's next press or key, in
 * that gesture (`keepStorage`): Firefox asks the person and only answers a
 * request made while they are doing something. Refused, it is asked again at
 * most once a day. Refusal is not an error, so it is logged and nothing more.
 */
const storageRequest = keepStorage({
  storage: typeof navigator !== 'undefined' && 'storage' in navigator ? navigator.storage : null,
  target: typeof window !== 'undefined' ? window : null,
  now: () => Date.now(),
  readAskedAt: readStorageAskedAt,
  writeAskedAt: writeStorageAskedAt,
});

function askToKeep(): void {
  storageRequest.afterSave();
}
