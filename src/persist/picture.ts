import type { Project } from '@/document/types';
import type { MediaStore } from '@/media/store';
import { ASPECT_RATIO, type Size } from '@/core/types';
import { createRenderRig, disposeRenderRig } from '@/core/render/rig';
import { drawStill } from '@/export/stills';
import { restMomentMs } from '@/templates/restMoment';
import { sceneLengthMs } from '@/document/select/timeline';
import { sceneStillProject, stillMomentMs } from '@/ui/timeline/sceneStills';
import { writePicture, type DesignPicture } from './summaries';

/**
 * Each design's small picture for the list of designs (D-214), drawn in the
 * studio after a save, never on Home: Home has no renderer, and the studio
 * already has the design's photos decoded.
 *
 * About 320 pixels wide, WebP where the browser can encode it and JPEG where
 * it cannot (Safari's canvas gives PNG for an unknown type, so the type of
 * what came back is checked). An image is drawn as it rests (D-155, D-163);
 * a video at its first scene's own picture moment, a little into it, so it
 * is not the blank first frame of an entrance.
 *
 * At most about once every 30 seconds while someone edits, plus once when
 * the page is hidden or closed. A picture is a convenience: it is drawn in
 * the browser's idle time after the save has finished, and anything that
 * goes wrong is silent.
 */

export const PICTURE_WIDTH = 320;
export const PICTURE_EVERY_MS = 30_000;

/** The picture's size for the design's shape, `PICTURE_WIDTH` wide. */
export function pictureSize(aspect: Project['aspect']): Size {
  const [w, h] = ASPECT_RATIO[aspect];
  return { w: PICTURE_WIDTH, h: Math.max(1, Math.round((PICTURE_WIDTH * h) / w)) };
}

/**
 * What is drawn, and when: an image as it rests; a video's first scene at
 * its picture moment, on the video's own clock (its layers show too), kept
 * inside the scene. Null for a video with no scenes yet: nothing to show.
 */
export function pictureFrame(project: Project): { readonly project: Project; readonly atMs: number } | null {
  const first = project.scenes[0];
  if (!first) return null;
  if (project.mode === 'showcase') return { project, atMs: restMomentMs(project) ?? 0 };
  const into = stillMomentMs(sceneStillProject(project, first));
  const length = sceneLengthMs(first);
  const atMs = Math.max(0, Math.min(length - 1, into > 0 ? into : Math.min(1_000, length / 3)));
  return { project, atMs };
}

/** WebP where the canvas can make it; otherwise JPEG; PNG only if that is all there is. */
async function encode(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const as = (type: string): Promise<Blob | null> => new Promise((resolve) => { canvas.toBlob(resolve, type, 0.8); });
  const webp = await as('image/webp');
  if (webp?.type === 'image/webp') return webp;
  const jpeg = await as('image/jpeg');
  return jpeg ?? webp;
}

/** Draws the design's picture. Null when there is nothing to draw or it could not be drawn. */
export async function drawPicture(project: Project, media: MediaStore): Promise<DesignPicture | null> {
  const frame = pictureFrame(project);
  if (frame === null || typeof document === 'undefined') return null;
  const size = pictureSize(project.aspect);
  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const rig = createRenderRig(media, () => false);
  try {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;
    // The design's own fonts, so its words are not drawn in a stand-in.
    await document.fonts.ready;
    await drawStill(ctx, frame.project, media, frame.atMs, rig);
    const blob = await encode(canvas);
    if (!blob) return null;
    return { type: blob.type, bytes: await blob.arrayBuffer(), at: Date.now() };
  } finally {
    disposeRenderRig(rig);
    canvas.width = 0;
    canvas.height = 0;
  }
}

export type PictureScheduler = {
  /** After a save that worked: draw soon, or when the 30 seconds are up. */
  readonly saved: (project: Project) => void;
  /** The page is being hidden or closed: draw what is waiting now. */
  readonly now: () => void;
};

export type PictureDeps = {
  readonly draw: (project: Project) => Promise<DesignPicture | null>;
  readonly keep: (id: string, picture: DesignPicture) => Promise<unknown>;
  readonly clock: () => number;
  readonly later: (run: () => void, ms: number) => () => void;
};

/**
 * The throttle, apart from the drawing so it is tested in Node. One design's
 * newest saved state waits; it is drawn when 30 seconds have passed since
 * the last picture, at once if they have, or when the page goes away. A
 * project already drawn as it is (the same document) is not drawn again.
 */
export function pictureScheduler(deps: PictureDeps): PictureScheduler {
  let waiting: Project | null = null;
  let lastAt = Number.NEGATIVE_INFINITY;
  let lastDrawn: Project | null = null;
  let cancel: (() => void) | null = null;
  let drawing = false;

  const run = (): void => {
    cancel?.();
    cancel = null;
    const project = waiting;
    if (project === null || drawing) return;
    waiting = null;
    if (project === lastDrawn) return;
    drawing = true;
    lastAt = deps.clock();
    void deps.draw(project)
      .then(async (picture) => {
        lastDrawn = project;
        if (picture !== null) await deps.keep(project.id, picture);
      })
      .catch(() => undefined)
      .finally(() => {
        drawing = false;
        // Saved again while this was drawn: its turn comes in the usual time.
        if (waiting !== null) schedule();
      });
  };

  const schedule = (): void => {
    if (cancel !== null || drawing) return;
    const wait = Math.max(0, lastAt + PICTURE_EVERY_MS - deps.clock());
    cancel = deps.later(run, wait);
  };

  return {
    saved: (project) => {
      // Another design opened meanwhile: the one left is drawn first, then this one waits its turn.
      if (waiting !== null && waiting.id !== project.id) run();
      waiting = project;
      schedule();
    },
    now: run,
  };
}

/** In the browser's idle time where it has one, so typing and playback come first. */
function whenIdle(run: () => void, ms: number): () => void {
  let idle: number | null = null;
  const timer = setTimeout(() => {
    if (typeof requestIdleCallback === 'function') idle = requestIdleCallback(run, { timeout: 2_000 });
    else run();
  }, ms);
  return () => {
    clearTimeout(timer);
    if (idle !== null && typeof cancelIdleCallback === 'function') cancelIdleCallback(idle);
  };
}

/** The studio's one scheduler, drawing with the open design's media. */
export function studioPictures(media: MediaStore): PictureScheduler {
  return pictureScheduler({
    draw: (project) => drawPicture(project, media).catch((error: unknown) => {
      console.warn('Design picture: could not be drawn.', error);
      return null;
    }),
    keep: writePicture,
    clock: () => Date.now(),
    later: whenIdle,
  });
}
