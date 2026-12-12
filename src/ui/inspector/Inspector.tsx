import { useEditor, type InspectorTab } from '@/state/store';
import { PhotosTab } from './tabs/PhotosTab';
import { TextTab } from './tabs/TextTab';
import { MotionTab } from './tabs/MotionTab';
import { LookTab } from './tabs/LookTab';
import { ElementsList } from './ElementsList';
import { OverlayPanel } from './OverlayPanel';
import { AudioPanel } from './AudioPanel';
import { TimelineEffectPanel } from '@/ui/effects/EffectEditors';
import { soundFor } from '@/audio/library';
import { inertWhen, useViewOnly, VIEW_ONLY_DIM } from '@/ui/team/viewOnly';
import { ViewOnlyNote } from '@/ui/team/ViewOnlyNote';

/*
 * Logo became part of Look, and its place went to Motion — the template's
 * motion properties and the effects library (D-105).
 *
 * Elements comes first (D-167): the list of everything in the design, the way
 * to whatever the other four tabs change — "I would prefer a way to see all
 * design elements and select them to update as I like." A fifth tab rather
 * than a section of Style: words and photos are not a style, and a list at
 * the top of Style would push its own settings out of sight.
 */
const TABS: readonly { id: InspectorTab; label: string }[] = [
  { id: 'elements', label: 'Elements' },
  { id: 'photos', label: 'Photos' },
  { id: 'text', label: 'Text' },
  { id: 'motion', label: 'Effects' },
  { id: 'look', label: 'Style' },
];

/**
 * §8. The inspector reads the template to know what controls to show — a
 * template with no text slots has no Text tab content, and one that does not
 * place a logo says so rather than offering a dead control.
 */
export function Inspector(): React.JSX.Element {
  const viewOnly = useViewOnly();
  if (!viewOnly) return <InspectorPanel />;
  /*
   * A team design this person cannot change (D-203): the panel stays in view,
   * so its settings can be read, but dimmed and inert, under a line that says
   * why. Nothing in it can be pressed, focused or typed into.
   */
  return (
    <div className="flex shrink-0 flex-col bg-panel" style={{ width: 'var(--w-inspector)' }} data-inspector-view-only>
      <ViewOnlyNote className="border-b border-l border-edge px-3 py-2" />
      <div className={`flex min-h-0 flex-1 ${VIEW_ONLY_DIM}`} {...inertWhen(true)} data-inspector-inert>
        <InspectorPanel />
      </div>
    </div>
  );
}

function InspectorPanel(): React.JSX.Element {
  const tab = useEditor((s) => s.inspectorTab);
  const setTab = useEditor((s) => s.setInspectorTab);
  // Resolved by AppShell once the lazy registry (D-029) has fetched it.
  const template = useEditor((s) => s.template);
  /**
   * An overlay is not a scene (§3C), so it has no photo slots, no template text
   * slots and no look. While one is selected the panel replaces the four tabs
   * rather than adding a fifth that would be empty the rest of the time.
   */
  const editingOverlay = useEditor((s) => s.selectedOverlay !== null);
  const editingAudio = useEditor((s) => s.selectedAudio !== null);
  // A sound effect from the library is a sound, not music (D-156).
  const editingSound = useEditor((s) => {
    const clip = s.project.audio.find((c) => c.id === s.selectedAudio);
    return clip !== undefined && soundFor(clip.mediaId)?.kind === 'effect';
  });
  const editingEffect = useEditor((s) => s.selectedEffect !== null);

  if (editingEffect) {
    return (
      <aside
        className="flex shrink-0 flex-col overflow-y-auto border-l border-edge bg-panel p-3"
        style={{ width: 'var(--w-inspector)' }}
        aria-label="Effect inspector"
      >
        <TimelineEffectPanel />
      </aside>
    );
  }

  if (editingAudio) {
    return (
      <aside
        className="flex shrink-0 flex-col overflow-y-auto border-l border-edge bg-panel p-3"
        style={{ width: 'var(--w-inspector)' }}
        aria-label={editingSound ? 'Sound inspector' : 'Music inspector'}
      >
        <AudioPanel />
      </aside>
    );
  }

  if (editingOverlay) {
    return (
      <aside
        className="flex shrink-0 flex-col overflow-y-auto border-l border-edge bg-panel p-3"
        style={{ width: 'var(--w-inspector)' }}
        aria-label="Overlay inspector"
        // Where focus goes when a layer is chosen from Elements (D-167).
        data-inspector-focus
        tabIndex={-1}
      >
        <OverlayPanel />
      </aside>
    );
  }

  return (
    <aside
      className="flex shrink-0 flex-col border-l border-edge bg-panel"
      style={{ width: 'var(--w-inspector)' }}
      aria-label="Inspector"
    >
      {/*
        * Tabs as a keyboard expects them (D-169): one Tab stop, the arrow
        * keys, Home and End move between them, and each names its panel.
        */}
      <div
        className="flex border-b border-edge px-1"
        role="tablist"
        aria-label="Inspector sections"
        onKeyDown={(event) => {
          const at = TABS.findIndex((t) => t.id === tab);
          const next = event.key === 'ArrowRight' ? (at + 1) % TABS.length
            : event.key === 'ArrowLeft' ? (at - 1 + TABS.length) % TABS.length
            : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : null;
          const to = next === null ? undefined : TABS[next];
          if (!to) return;
          event.preventDefault();
          // Not also a nudge of whatever is selected on the picture.
          event.stopPropagation();
          setTab(to.id);
          event.currentTarget.querySelector<HTMLElement>(`[data-inspector-tab="${to.id}"]`)?.focus();
        }}
      >
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`inspector-tab-${id}`}
            data-inspector-tab={id}
            aria-selected={tab === id}
            aria-controls="inspector-panel"
            tabIndex={tab === id ? 0 : -1}
            onClick={() => { setTab(id); }}
            // Words, the chosen one in ink over an accent rule (D-174).
            className="ui-tab flex-1 whitespace-nowrap px-1 py-3 text-[12px]"
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3" role="tabpanel" id="inspector-panel" aria-labelledby={`inspector-tab-${tab}`}>
        {tab === 'elements' && <ElementsList />}
        {tab === 'photos' && <PhotosTab template={template} />}
        {tab === 'text' && <TextTab template={template} />}
        {tab === 'motion' && <MotionTab template={template} />}
        {tab === 'look' && <LookTab template={template} />}
      </div>
    </aside>
  );
}
