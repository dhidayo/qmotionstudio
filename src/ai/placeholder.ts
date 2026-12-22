import type { Project } from '@/document/types';
import { decodeImage } from '@/media/image/decode';
import { isSampleId } from '@/media/sampleNames';
import type { MediaStore } from '@/media/store';

/**
 * The plain frame an AI design's preview shows where a photo goes, when the
 * person has no photos of their own in the design (D-232). The bundled
 * samples are pictures of other things (a bag, a trainer, a watch) and made
 * a bakery's poster look like someone else's; a neutral frame that says
 * "Your photo here" shows the layout without pretending. Drawn once, kept in
 * memory only, and never written into a design: the preview copy alone
 * points at it.
 */

export const PLACEHOLDER_ID = 'ai-preview:your-photo';

/** A copy of the design for its preview, with every sample photo swapped for the frame. */
export function withPlaceholders(project: Project): Project {
  const swap = (id: string): string => (isSampleId(id) ? PLACEHOLDER_ID : id);
  return {
    ...project,
    scenes: project.scenes.map((scene) => ({
      ...scene,
      inputs: { ...scene.inputs, photos: scene.inputs.photos.map((photo) => ({ ...photo, mediaId: swap(photo.mediaId) })) },
    })),
    overlays: project.overlays.map((overlay) => (
      'mediaId' in overlay.content && typeof overlay.content.mediaId === 'string' && isSampleId(overlay.content.mediaId)
        ? { ...overlay, content: { ...overlay.content, mediaId: PLACEHOLDER_ID } }
        : overlay
    )),
  };
}

/** True when the design shows any sample photo (so its preview needs the frame). */
export function usesSamples(project: Project): boolean {
  return project.scenes.some((scene) => scene.inputs.photos.some((photo) => isSampleId(photo.mediaId)))
    || project.overlays.some((overlay) => 'mediaId' in overlay.content && typeof overlay.content.mediaId === 'string' && isSampleId(overlay.content.mediaId));
}

/** Draws the frame and puts it in the media store, once. */
export async function loadPlaceholder(store: MediaStore): Promise<void> {
  if (store.has(PLACEHOLDER_ID)) return;
  const width = 900;
  const height = 1200;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (g === null) throw new Error('Could not draw the photo frame.');
  // A light, warm grey that reads as "empty" on a light or a dark design.
  g.fillStyle = '#e6e3de';
  g.fillRect(0, 0, width, height);
  g.strokeStyle = '#b9b4ac';
  g.lineWidth = 6;
  g.setLineDash([26, 18]);
  g.strokeRect(36, 36, width - 72, height - 72);
  g.setLineDash([]);
  // A simple picture mark: a frame with a hill and a sun.
  const cx = width / 2;
  const cy = height / 2 - 70;
  g.lineWidth = 10;
  g.lineJoin = 'round';
  g.strokeStyle = '#8f8a82';
  g.strokeRect(cx - 110, cy - 80, 220, 160);
  g.beginPath();
  g.moveTo(cx - 100, cy + 70);
  g.lineTo(cx - 30, cy - 5);
  g.lineTo(cx + 20, cy + 40);
  g.lineTo(cx + 55, cy + 10);
  g.lineTo(cx + 100, cy + 70);
  g.stroke();
  g.beginPath();
  g.arc(cx + 50, cy - 35, 18, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#6f6a63';
  g.font = '600 64px system-ui, -apple-system, "Segoe UI", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('Your photo here', cx, cy + 190);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((made) => { if (made === null) reject(new Error('Could not draw the photo frame.')); else resolve(made); }, 'image/png');
  });
  store.set(await decodeImage(blob, { id: PLACEHOLDER_ID, name: 'Your photo here', artboardLongestEdge: 1080, use: 'preview' }));
}
