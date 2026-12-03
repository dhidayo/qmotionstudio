import { useEffect, useMemo, useRef, useState } from 'react';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import * as actions from '@/document/actions';
import { createSceneFrom, newId } from '@/document/defaults';
import type { Project } from '@/document/types';
import { migrate } from '@/document/migrate';
import { listProjects } from '@/persist/db';
import { restoreMedia } from '@/persist/media';
import { useMediaStore } from '@/ui/media/MediaProvider';
import { projectPhotos, referencedMedia } from '@/document/select/media';
import { noHover } from '@/ui/library/PlayingPreview';
import { CardPicture, useHoverIntent } from '@/ui/library/CardPicture';
import { sceneAddTrial, sceneReplaceTrial } from '@/ui/library/useTrialProject';
import { useEntitlements } from '@/entitlements';
import { posterUrl, sceneTemplates, type TemplateSummary } from '@/templates/manifest';
import { purposeOf } from '@/templates/purpose';
import { groupOrder, orderWithin } from '@/templates/workspaces';
import { useWorkspace } from '@/state/workspace';
import { loadSceneTemplate } from '@/templates/registry';
import { designFailureMessage } from '@/ui/shell/failures';
import { useEditor } from '@/state/store';

/**
 * Choosing what kind of scene to add, or what a scene should become (D-097).
 *
 * "When I click + Scene, I am not able to specify the type of scene I need…
 * one is basically forced on me." It was: "+ Scene" copied whichever scene was
 * selected, and in Motion Ads the library lists ad templates — so there was no
 * way at all to put a Soft Pop beat after a Kinetic Type one, or to change one
 * beat's design without rebuilding it.
 *
 * Every scene template is here, grouped as the library groups them, with Blank
 * first for building from nothing. The same picker does both jobs:
 *
 *   add      a new scene after the selected one, carrying the person's logo
 *            and look forward (D-098) so it matches what is already there. Its
 *            photo spots start on the design's samples (D-166): "A new scene
 *            added should not inherit the pictures of previous scene". The
 *            person's photos wait under Photo spots, one tap each (D-165).
 *   replace  the selected scene takes the new design and keeps its photos, its
 *            text where the slots line up, and its length where the new
 *            design allows it — changing the look of a beat should not cost
 *            its content or its place in the timing.
 *
 * Pro designs are badged and selectable, as in the library: the gate is at
 * export, never at looking.
 */
export function ScenePicker({
  mode,
  onClose,
}: {
  mode: 'add' | 'replace';
  onClose: () => void;
}): React.JSX.Element {
  const project = useEditor((s) => s.project);
  const index = useEditor((s) => s.selectedScene);
  const dispatch = useEditor((s) => s.dispatch);
  const selectScene = useEditor((s) => s.selectScene);
  const showToast = useEditor((s) => s.showToast);
  const { limits } = useEntitlements(project.mode);

  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  // Where a new scene comes from (D-140, D-155): the library, or an image already made and saved.
  const [source, setSource] = useState<'library' | 'mine'>('library');
  const search = useRef<HTMLInputElement | null>(null);

  const current = project.scenes[index];

  /*
   * Typing straight away with a keyboard; on a touch screen the search waits
   * to be tapped (D-113). Focusing it there raised the on-screen keyboard over
   * half the list before anything had been asked for.
   */
  useEffect(() => { if (!noHover()) search.current?.focus(); }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [onClose]);

  const all = useMemo(() => sceneTemplates(), []);
  const workspace = useWorkspace();
  const blank = all.find((t) => t.id === 'blank');

  const groups = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    const matches = (t: TemplateSummary): boolean =>
      wanted.length === 0
      || t.name.toLowerCase().includes(wanted)
      || t.category.toLowerCase().includes(wanted)
      || purposeOf(t).toLowerCase().includes(wanted)
      || t.blurb.toLowerCase().includes(wanted);
    // By purpose, in the order the library opens for this person (D-143, D-149).
    return groupOrder(workspace, 'scene')
      .map((category) => ({
        category,
        templates: orderWithin(workspace, category, all.filter((t) => purposeOf(t) === category && t.listed !== false && matches(t))),
      }))
      .filter((group) => group.templates.length > 0);
  }, [all, query, workspace]);

  const choose = async (summary: TemplateSummary): Promise<void> => {
    if (busy !== null || !current) return;
    setBusy(summary.id);
    try {
      const template = await loadSceneTemplate(summary.id);

      if (mode === 'add') {
        const scene = createSceneFrom(template.id, {
          durationMs: template.defaultDurationMs,
          photoCount: template.photoSlots.default,
          from: current,
        });
        dispatch(actions.addScene(scene, index + 1));
        selectScene(index + 1);
        showToast(projectPhotos(project).length > 0 && template.photoSlots.max > 0
          ? `Added “${template.name}” as scene ${index + 2}, with sample photos. Yours are in Photos, one tap each.`
          : `Added “${template.name}” as scene ${index + 2}.`);
      } else if (current.templateId === template.id) {
        // Already this design: nothing to change, and nothing to announce.
      } else {
        // Keep the beat's place in the timing, inside what the new design allows.
        const durationMs = Math.max(
          template.minDurationMs,
          Math.min(current.durationMs, template.maxDurationMs),
        );
        dispatch(actions.setTemplate(template.id, { durationMs, photoSlots: template.photoSlots }));
        showToast(`Scene ${index + 1} is now “${template.name}”.`);
      }
      onClose();
    } catch (error: unknown) {
      // §16: a design that will not load is a real failure, said out loud.
      console.error(`Could not load the "${summary.id}" design.`, error);
      showToast(designFailureMessage(error));
      setBusy(null);
    }
  };

  const title = mode === 'add' ? 'Add a scene' : `Change scene ${index + 1}`;
  const hint = mode !== 'add'
    ? 'The scene keeps its photos, its text where the new design has room for it, and its length.'
    : source === 'mine'
      ? 'Your image comes in animated, as it plays in Image, with its words and photos, after the selected scene.'
      : 'It goes after the selected scene, with your logo and colours. It starts with sample photos; yours are one tap away in Photos.';

  // Focus goes in, goes round inside, and comes back when it closes (D-169).
  const dialogBox = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogBox);

  return (
    <div
      ref={dialogBox}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      /* A sheet from the bottom on a phone (D-109), a window on a computer. */
      className="scrim fixed inset-0 z-50 flex flex-col justify-end sm:items-center sm:justify-center sm:p-4"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      {/* The shared window (D-178): frosted, the same header as every picker. */}
      <div className="glass ui-dialog ui-picker sm:w-[880px]">
        <div className="ui-dialog-head">
          <div className="min-w-0 flex-1">
            <h2 className="ui-dialog-title">{title}</h2>
            <p className="ui-dialog-note">{hint}</p>
          </div>
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(event) => { setQuery(event.target.value); }}
            placeholder={mode === 'add' && source === 'mine' ? 'Search your images' : 'Search designs'}
            aria-label={mode === 'add' && source === 'mine' ? 'Search your images' : 'Search designs'}
            className="ui-field ui-search order-last w-full sm:order-none sm:w-52"
          />
          <button type="button" onClick={onClose} className="ui-btn ui-btn--secondary min-h-11 sm:min-h-8">
            Cancel
          </button>
        </div>

        {mode === 'add' && (
          <div className="ui-dialog-bar" role="tablist" aria-label="Where the scene comes from">
            {([['library', 'New scene'], ['mine', 'Your images']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={source === value}
                onClick={() => { setSource(value); }}
                className={`ui-chip ui-chip--pick min-h-8 shrink-0 px-3 text-[12.5px] ${source === value ? 'chip-on' : 'text-ink-muted'}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {mode === 'add' && source === 'mine' ? (
          <MyDesigns query={query} onAdded={onClose} />
        ) : (
        <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {blank && query.trim().length === 0 && (
            <section className="mb-5">
              <h3 className="ui-overline mb-2">Start from nothing</h3>
              <button
                type="button"
                onClick={() => { void choose(blank); }}
                disabled={busy !== null}
                aria-label="Blank — a background to build on with photos, text and video"
                // The shared drop look (D-178); the current design ringed in ink.
                className={`ui-drop flex w-full items-center gap-3 px-3.5 py-3 text-left ${current?.templateId === 'blank' ? 'border-solid border-ink' : ''}`}
              >
                <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-md bg-panel text-[22px] text-ink-muted shadow-sm">
                  +
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold">Blank</span>
                  <span className="block text-[11.5px] leading-snug text-ink-muted">
                    A background and your logo. Add photos, text and video with + Photos, + Text and + Video clip, and give each its own motion.
                  </span>
                </span>
              </button>
            </section>
          )}

          {groups.length === 0 && (
            <p className="ui-empty">No designs match “{query}”.</p>
          )}

          {groups.map((group) => (
            <section key={group.category} className="mb-5 last:mb-1">
              <h3 className="ui-overline mb-2">{group.category}</h3>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-6">
                {group.templates.map((template) => (
                  <PickerCard
                    key={template.id}
                    template={template}
                    current={mode === 'replace' && current?.templateId === template.id}
                    pro={template.tier === 'pro' && !limits.proTemplates}
                    loading={busy === template.id}
                    disabled={busy !== null}
                    onChoose={() => { void choose(template); }}
                    trial={mode === 'add' ? sceneAddTrial : sceneReplaceTrial}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
        )}
      </div>
    </div>
  );
}

/**
 * Images made and saved on their own, as scenes (D-140, D-155): "Can I design
 * multiple and save, then, on video I can do Add scene and the options will
 * be new scene or saved scene." Each comes in whole — its photos, words, look,
 * logo and effects, and the layers added on top of it — after the selected
 * scene, animated as it plays in Image: "the Design, if added to Video or
 * scene, then, the animated version is what is used for that space". The
 * saved image itself is untouched: the video gets a copy.
 */
function MyDesigns({ query, onAdded }: { query: string; onAdded: () => void }): React.JSX.Element {
  const projectId = useEditor((s) => s.project.id);
  const index = useEditor((s) => s.selectedScene);
  const dispatch = useEditor((s) => s.dispatch);
  const selectScene = useEditor((s) => s.selectScene);
  const showToast = useEditor((s) => s.showToast);
  const media = useMediaStore();
  const [designs, setDesigns] = useState<readonly Project[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void listProjects()
      .then((stored) => {
        if (!alive) return;
        const found: Project[] = [];
        for (const entry of stored) {
          const result = migrate({ ...entry.project, schemaVersion: entry.schemaVersion });
          if (result.ok && result.project.mode === 'showcase' && result.project.id !== projectId && result.project.scenes.length > 0) found.push(result.project);
        }
        setDesigns(found);
      })
      .catch((error: unknown) => {
        console.error('Could not read your saved images.', error);
        if (alive) setDesigns([]);
      });
    return () => { alive = false; };
  }, [projectId]);

  const use = async (design: Project): Promise<void> => {
    const scene = design.scenes[0];
    if (!scene || busy !== null) return;
    setBusy(design.id);
    try {
      // Its photos are on this device; bring them in before the scene arrives.
      await restoreMedia(media, referencedMedia(design));
      await loadSceneTemplate(scene.templateId);
      // The scene and the layers over it, in one step one undo takes back.
      dispatch(actions.addSceneWithLayers({ ...scene, id: newId('scn') }, design.overlays, index + 1));
      selectScene(index + 1);
      showToast(`Added your image “${design.name}” as scene ${index + 2}.`);
      onAdded();
    } catch (error: unknown) {
      console.error(`Could not add the image "${design.name}".`, error);
      showToast('That image could not be added. Try again.');
      setBusy(null);
    }
  };

  const wanted = query.trim().toLowerCase();
  const shown = (designs ?? []).filter((d) => wanted.length === 0 || d.name.toLowerCase().includes(wanted));

  return (
    <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain" data-my-designs>
      {designs === null && <p className="ui-empty">Reading your images…</p>}
      {designs !== null && designs.length === 0 && (
        <p className="ui-empty">
          No saved images yet. Make one with Menu → New image; it is saved as you go, and comes here to be a scene.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
        {shown.map((design) => {
          const scene = design.scenes[0];
          return (
            <button
              key={design.id}
              type="button"
              data-my-design={design.id}
              disabled={busy !== null}
              onClick={() => { void use(design); }}
              className="ui-card disabled:cursor-wait"
            >
              {/* The image's own ground behind its picture: the design is the colour (D-178). */}
              <span className="ui-card-ground relative aspect-square w-full" style={{ background: scene?.inputs.look.palette.bg }}>
                {scene && <img src={posterUrl(scene.templateId)} alt="" loading="lazy" className="absolute inset-0 size-full object-cover opacity-90" />}
              </span>
              <span className="ui-card-label font-semibold">{busy === design.id ? 'Adding…' : design.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PickerCard({
  template,
  current,
  pro,
  loading,
  disabled,
  onChoose,
  trial,
}: {
  template: TemplateSummary;
  current: boolean;
  pro: boolean;
  loading: boolean;
  disabled: boolean;
  onChoose: () => void;
  /** What a hovered card plays: the scene as adding or changing to this design would make it. */
  trial: (templateId: string) => Promise<Project>;
}): React.JSX.Element {
  const shape = useEditor((s) => s.project.aspect);
  const hover = useHoverIntent();
  return (
    <button
      type="button"
      onClick={onChoose}
      disabled={disabled}
      {...hover.bind}
      title={template.blurb}
      aria-label={`${template.name}${pro ? ', Pro' : ''}${current ? ', current design' : ''}`}
      // The shared card; the scene's current design ringed in ink, never the accent (D-178).
      className={`ui-card group relative disabled:cursor-wait ${current ? 'card-on' : ''}`}
    >
      {/*
        * In the frame shape of the video it joins (D-150), and moving only in
        * that shape: live with this scene's own work when a mouse rests on it
        * (D-160).
        */}
      <span className="ui-card-ground relative w-full" data-card-shape={shape} style={{ aspectRatio: shape.replace(':', ' / ') }}>
        <CardPicture template={template} shape={shape} playsItself={noHover()} resting={hover.resting} trial={trial} />
        {loading && (
          <span className="absolute inset-0 grid place-items-center bg-panel/75 text-[11.5px] font-semibold">
            Adding…
          </span>
        )}
      </span>
      <span className={`ui-card-label ${current ? 'font-semibold' : 'font-normal text-ink-muted'}`}>
        {template.name}
      </span>
      {pro && <span className="ui-badge ui-badge--pro pointer-events-none absolute right-1.5 top-1.5">Pro</span>}
      {current && <span className="ui-badge ui-badge--ink pointer-events-none absolute left-1.5 top-1.5">Now</span>}
    </button>
  );
}
