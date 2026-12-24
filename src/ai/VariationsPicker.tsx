import { useEffect, useState } from 'react';
import type { Project } from '@/document/types';
import { ASPECT_RATIO } from '@/core/types';
import { loadSamples, sampleNamesIn } from '@/media/samples';
import { loadPlaceholder, usesSamples, withPlaceholders } from './placeholder';
import { drawPicture } from '@/persist/picture';
import { useMediaStore } from '@/ui/media/MediaProvider';

/**
 * The three designs made from a description (D-230), side by side as
 * pictures, each with Open. Nothing is saved until one is picked; the
 * others are let go when the window closes.
 */

type Picture = { readonly url: string } | { readonly url: null; readonly failed: boolean };

export function VariationsPicker({
  projects,
  fallback,
  busy,
  onPick,
  onBack,
}: {
  readonly projects: readonly Project[];
  /** These are starting designs for the purpose, not made from the description. */
  readonly fallback: boolean;
  /** The id of the design being opened. */
  readonly busy: string | null;
  readonly onPick: (project: Project) => void;
  readonly onBack: () => void;
}): React.JSX.Element {
  const media = useMediaStore();
  const [pictures, setPictures] = useState<Readonly<Record<string, Picture>>>({});

  useEffect(() => {
    const life = { alive: true };
    const urls: string[] = [];
    void (async () => {
      for (const project of projects) {
        let picture: Picture = { url: null, failed: true };
        try {
          // The person's own photos where they have some; otherwise a plain frame, never unrelated sample photos (D-232).
          const shown = usesSamples(project) ? withPlaceholders(project) : project;
          if (shown !== project) await loadPlaceholder(media);
          await loadSamples(media, { artboardLongestEdge: 1080, names: sampleNamesIn(shown) });
          const drawn = await drawPicture(shown, media);
          if (drawn !== null) {
            const url = URL.createObjectURL(new Blob([drawn.bytes], { type: drawn.type }));
            urls.push(url);
            picture = { url };
          }
        } catch (error: unknown) {
          console.error('Could not draw a design’s picture.', error);
        }
        if (!life.alive) return;
        setPictures((now) => ({ ...now, [project.id]: picture }));
      }
    })();
    return () => {
      life.alive = false;
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [projects, media]);

  return (
    <div data-ai-variations>
      <p className="ui-dialog-note mb-3" role="status">
        {fallback
          ? 'We could not make designs from your description this time, so here are three starting designs for it.'
          : 'Pick one to open it. You can change everything after; nothing is saved until you pick.'}
      </p>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {projects.map((project, index) => {
          const [w, h] = ASPECT_RATIO[project.aspect];
          const picture = pictures[project.id];
          const scenes = project.scenes.length;
          return (
            <li key={project.id} data-ai-variation={index} className="ui-row flex flex-col gap-2 p-2">
              <div
                className="flex w-full items-center justify-center overflow-hidden rounded-md bg-sunk"
                style={{ aspectRatio: `${String(w)} / ${String(h)}`, maxHeight: 320 }}
              >
                {picture === undefined && <span className="text-[11px] text-ink-faint">Drawing…</span>}
                {picture !== undefined && picture.url !== null && (
                  <img loading="lazy" decoding="async" src={picture.url} alt={`Preview of ${project.name}`} className="block h-full w-full object-contain" data-ai-preview />
                )}
                {picture !== undefined && picture.url === null && <span className="text-[11px] text-ink-faint">No preview</span>}
              </div>
              <div className="min-w-0">
                <p className="m-0 truncate text-[13px] font-medium">{project.name}</p>
                <p className="m-0 text-[11px] text-ink-muted">
                  {project.mode === 'motionAd' ? `Video · ${String(scenes)} ${scenes === 1 ? 'scene' : 'scenes'}` : 'Image'} · {project.aspect}
                </p>
              </div>
              <button
                type="button"
                onClick={() => { onPick(project); }}
                disabled={busy !== null}
                aria-label={`Open ${project.name}`}
                className="ui-btn ui-btn--primary pointer-coarse:min-h-11"
              >
                {busy === project.id ? 'Opening…' : 'Open'}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex justify-start">
        <button type="button" onClick={onBack} disabled={busy !== null} className="ui-btn ui-btn--secondary">
          Change the description
        </button>
      </div>
    </div>
  );
}
