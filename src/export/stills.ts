import type { Project } from '@/document/types';
import type { Size } from '@/core/types';
import { referencedMedia, videoDemands } from '@/document/select/media';
import { createRenderRig, disposeRenderRig, type MediaResolver, type RenderRig } from '@/core/render/rig';
import { decodeImage } from '@/media/image/decode';
import { renderFrame } from '@/core/render/renderFrame';
import { loadTemplate } from '@/templates/registry';
import { loadArtFor } from '@/core/art/load';
import type { MediaStore } from '@/media/store';
import type { ImageFormat } from './imagePresets';

/**
 * An image as a picture (D-155): a post, a YouTube thumbnail, a blog header.
 *
 * One frame, from the same renderer as the preview and the video, so the
 * picture is exactly what was on screen — the frame `pictureMomentMs` names,
 * drawn at the size asked for. Watermarked on the free plan, like a video.
 *
 * Replaces D-135's carousel of a video's scenes: "On Video, only video can be
 * exported", so pictures are Image's alone, and an image is one scene.
 */

/** Tried in turn when a destination limits the file's size; the first that fits is kept. */
export const JPEG_QUALITIES = [0.92, 0.85, 0.78, 0.7] as const;

/**
 * Draws the frame at `atMs` onto `ctx`, once everything it needs is in: the
 * designs (a design still loading draws a blank), the effects' and stickers'
 * drawing, and any video layer's frame
 * at that moment, decoded first as the video export does (D-051).
 */
export async function drawStill(
  ctx: CanvasRenderingContext2D,
  project: Project,
  media: MediaStore,
  atMs: number,
  rig: RenderRig,
): Promise<void> {
  await Promise.all([
    ...[...new Set(project.scenes.map((scene) => scene.templateId))]
      .filter((id) => !id.startsWith('__'))
      .map((id) => loadTemplate(id)),
    // Its effects' and stickers' drawing too (D-180).
    loadArtFor(project),
  ]);
  for (const demand of videoDemands(project, atMs)) await media.prefetchVideo(demand.mediaId, demand.timeMs);
  renderFrame(ctx, project, atMs, rig);
}

/**
 * Encodes at the first quality that comes in under `maxBytes` — YouTube takes
 * a thumbnail up to 2 MB — or the smallest tried, saying it did not fit.
 * Without a limit, or for a PNG (which has no quality), the first is kept.
 */
export async function encodeWithin(
  encode: (quality: number) => Promise<Blob>,
  format: ImageFormat,
  maxBytes: number | undefined,
): Promise<{ readonly blob: Blob; readonly fits: boolean }> {
  const qualities = format === 'jpeg' && maxBytes !== undefined ? JPEG_QUALITIES : JPEG_QUALITIES.slice(0, 1);
  let blob: Blob | null = null;
  for (const quality of qualities) {
    blob = await encode(quality);
    if (maxBytes === undefined || blob.size <= maxBytes) return { blob, fits: true };
  }
  if (!blob) throw new Error('Images: nothing was encoded.');
  return { blob, fits: false };
}

export async function renderStill(options: {
  readonly project: Project;
  readonly media: MediaStore;
  readonly size: Size;
  /** On the project clock. */
  readonly atMs: number;
  readonly watermark: boolean;
  readonly format: ImageFormat;
  readonly maxBytes?: number | undefined;
}): Promise<{ readonly blob: Blob; readonly fits: boolean }> {
  const { project, media, size, atMs, watermark, format, maxBytes } = options;
  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Images: could not acquire a 2D context.');
  const sharp = await exportBitmaps(project, media, size);
  const rig = createRenderRig(sharp.resolver, () => watermark);
  try {
    await drawStill(ctx, project, media, atMs, rig);
    const type = format === 'png' ? 'image/png' : 'image/jpeg';
    return await encodeWithin(
      (quality) => new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((made) => { if (made) resolve(made); else reject(new Error(`Images: the ${size.w}×${size.h} picture could not be encoded.`)); }, type, quality);
      }),
      format,
      maxBytes,
    );
  } finally {
    disposeRenderRig(rig);
    sharp.dispose();
    // Let go of the pixels at once: a 4K canvas holds 33 MB, which a phone notices.
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** The longest edge the preview's photos are kept for (src/ui/media/useUpload.ts and the rest). */
const PREVIEW_LONGEST_EDGE = 1920;

/**
 * §9's export-resolution photographs, for a picture larger than the
 * preview's (D-171).
 *
 * The editor keeps each photo at the preview's size (`previewSize`), which
 * covers any picture up to 1920 on its long edge — every free size. A 4K
 * picture would be drawn from those and come out soft, so its photos are
 * decoded again from their files at the size it needs, one at a time, and
 * let go as soon as it is encoded.
 */
async function exportBitmaps(
  project: Project,
  media: MediaStore,
  size: Size,
): Promise<{ readonly resolver: MediaResolver; readonly dispose: () => void }> {
  const longest = Math.max(size.w, size.h);
  if (longest <= PREVIEW_LONGEST_EDGE) return { resolver: media, dispose: () => undefined };

  const sharper = new Map<string, ImageBitmap>();
  for (const id of referencedMedia(project)) {
    const entry = media.get(id);
    if (entry?.kind !== 'image') continue;
    const decoded = await decodeImage(entry.blob, { id, name: entry.name, artboardLongestEdge: longest / 2 });
    if (decoded.bitmap !== null && decoded.width > entry.width) sharper.set(id, decoded.bitmap);
    else decoded.bitmap?.close();
  }
  return {
    resolver: {
      getBitmap: (id) => sharper.get(id) ?? media.getBitmap(id),
      getVideoFrame: (id, timeMs) => media.getVideoFrame(id, timeMs),
    },
    dispose: () => { for (const bitmap of sharper.values()) bitmap.close(); },
  };
}
