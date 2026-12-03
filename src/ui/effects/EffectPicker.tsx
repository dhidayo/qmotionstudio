import { useEffect, useMemo, useRef, useState } from 'react';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { ELEMENT_EFFECTS, FRAME_EFFECTS } from '@/core/effects/catalog';
import {
  ELEMENT_CATEGORIES, FRAME_CATEGORIES,
  type ElementCategory, type ElementEffectInfo, type FrameCategory, type FrameEffectInfo,
} from '@/core/effects/types';
import { useEditor } from '@/state/store';
import { useMediaStore } from '@/ui/media/MediaProvider';
import { noHover } from '@/ui/library/PlayingPreview';
import { useOverlays, type PickerState } from '@/ui/shell/overlays';
import { SideScroll } from '@/ui/shell/SideScroll';
import { EffectPreview, type PreviewEffect } from './EffectPreview';
import { addElementEffect, addFrameEffect } from './addEffect';
import { CurrentEffects } from './EffectEditors';

/**
 * The effect library (D-100).
 *
 * One dialog for every way in — "+ Effect" on the timeline, "Add effect" in
 * the Motion panel, "Effects…", "Entrance…" or "Exit…" on a right-click — that
 * shows the effects that make sense where it was opened from: whole-picture
 * effects for a scene or the timeline, element effects for one thing.
 *
 * Every card is a live preview drawn by the real renderer, so choosing is
 * looking, not reading descriptions.
 */

const CATEGORY_NOTES: Readonly<Record<FrameCategory | ElementCategory, string>> = {
  Atmosphere: 'Things in the air',
  Light: 'Glows, flares and flashes',
  Camera: 'The whole frame moves',
  Stylize: 'Looks and textures',
  Entrance: 'How it arrives',
  Exit: 'How it leaves',
  Emphasis: 'While it is on screen',
};

type Card = { readonly id: string; readonly name: string; readonly blurb: string; readonly category: FrameCategory | ElementCategory; readonly effect: PreviewEffect };

export function EffectPicker(): React.JSX.Element | null {
  const picker = useOverlays((s) => s.picker);
  if (!picker) return null;
  return <PickerDialog picker={picker} />;
}

function PickerDialog({ picker }: { picker: PickerState }): React.JSX.Element {
  const close = useOverlays((s) => s.closePicker);
  const showToast = useEditor((s) => s.showToast);
  const palette = useEditor((s) => s.project.scenes[s.selectedScene]?.inputs.look.palette ?? s.project.brand.palette);
  const media = useMediaStore();
  const photoId = useEditor((s) => {
    const scene = s.project.scenes[s.selectedScene];
    return scene?.inputs.photos[0]?.mediaId ?? null;
  });

  const forElement = picker.target.kind === 'element';
  const categories: readonly (FrameCategory | ElementCategory)[] = forElement ? ELEMENT_CATEGORIES : FRAME_CATEGORIES;
  const [category, setCategory] = useState<FrameCategory | ElementCategory | 'All'>(
    picker.category && categories.includes(picker.category) ? picker.category : 'All',
  );
  const [query, setQuery] = useState('');
  const [hovered, setHovered] = useState<string | null>(null);
  const search = useRef<HTMLInputElement | null>(null);

  /*
   * Typing straight away with a keyboard; on a touch screen the search waits
   * to be tapped (D-113). Focusing it there raised the on-screen keyboard over
   * half the list before anything had been asked for.
   */
  useEffect(() => { if (!noHover()) search.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, [close]);

  const cards = useMemo((): readonly Card[] => {
    const frame = (def: FrameEffectInfo): Card => ({ id: def.id, name: def.name, blurb: def.blurb, category: def.category, effect: { kind: 'frame', def } });
    const element = (def: ElementEffectInfo): Card => ({ id: def.id, name: def.name, blurb: def.blurb, category: def.category, effect: { kind: 'element', def } });
    return forElement ? ELEMENT_EFFECTS.map(element) : FRAME_EFFECTS.map(frame);
  }, [forElement]);

  const wanted = query.trim().toLowerCase();
  const visible = cards.filter((card) =>
    (category === 'All' || card.category === category)
    && (wanted.length === 0 || `${card.name} ${card.blurb} ${card.category}`.toLowerCase().includes(wanted)),
  );
  const groups = categories
    .map((name) => ({ name, cards: visible.filter((card) => card.category === name) }))
    .filter((group) => group.cards.length > 0);

  const choose = (card: Card): void => {
    try {
      const message = card.effect.kind === 'frame'
        ? addFrameEffect(picker.target.kind === 'timeline' ? { kind: 'timeline' } : { kind: 'scene' }, card.effect.def)
        : picker.target.kind === 'element'
          ? addElementEffect(picker.target, card.effect.def)
          : 'That effect is for a single element — select one first.';
      showToast(message);
      close();
    } catch (error: unknown) {
      // §16: never silently.
      console.error(`Could not add the "${card.id}" effect.`, error);
      showToast('That effect could not be added. Try another, or reload the page.');
    }
  };

  // No hover on a phone: the cards on screen play by themselves instead.
  const touch = typeof matchMedia === 'function' && matchMedia('(hover: none)').matches;
  const title = picker.target.kind === 'element'
    ? `Effects for ${picker.target.label}`
    : picker.target.kind === 'timeline' ? 'Add an effect to the timeline' : 'Add an effect to this scene';
  const hint = picker.target.kind === 'element'
    ? 'Added on top of how it already moves. Change when it runs, how strong, and its settings in the panel.'
    : picker.target.kind === 'timeline'
      ? 'Goes at the playhead and covers everything — scenes and layers. Drag it on the FX lane to move it.'
      : 'Moods cover the whole scene; moments go at the playhead. Fine-tune them here or in Effects.';

  // Focus goes in, goes round inside, and comes back when it closes (D-169).
  const dialogBox = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogBox);

  return (
    <div
      ref={dialogBox}
      role="dialog"
      aria-modal="true"
      aria-label="Effects"
      /* A sheet from the bottom on a phone (D-109), a window on a computer. */
      className="scrim fixed inset-0 z-50 flex flex-col justify-end sm:items-center sm:justify-center sm:p-4"
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      {/* The shared window (D-178): frosted, the same header as every picker. */}
      <div className="glass ui-dialog ui-picker sm:w-[960px]">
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
            placeholder="Search effects"
            aria-label="Search effects"
            className="ui-field ui-search order-last w-full sm:order-none sm:w-52"
          />
          <button type="button" onClick={close} className="ui-btn ui-btn--secondary min-h-11 sm:min-h-8">
            Cancel
          </button>
        </div>

        {/* One row that scrolls sideways where it does not fit, its edges fading (D-179). */}
        <SideScroll watch={categories.length} className="ui-dialog-bar flex-1 sm:flex-wrap" rowProps={{ role: 'tablist', 'aria-label': 'Effect categories' }}>
          {(['All', ...categories] as const).map((name) => {
            const on = category === name;
            return (
              <button
                key={name}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => { setCategory(name); }}
                className={`ui-chip ui-chip--pick min-h-8 shrink-0 px-3 text-[12.5px] ${on ? 'chip-on' : 'text-ink-muted'}`}
              >
                {name}
              </button>
            );
          })}
        </SideScroll>

        <div className="ui-dialog-body min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {/* What is on it already, editable and removable, before adding more (D-138). */}
          {picker.target.kind === 'element' && <CurrentEffects target={{ kind: 'element', target: picker.target.target }} />}
          {picker.target.kind === 'scene' && <CurrentEffects target={{ kind: 'scene' }} />}
          {groups.length === 0 && (
            <p className="ui-empty">No effects match “{query}”.</p>
          )}
          {groups.map((group) => (
            <section key={group.name} className="mb-5 last:mb-1">
              <h3 className="ui-overline mb-2 flex flex-wrap items-baseline gap-x-2">
                {group.name}
                <span className="ui-overline-note">{CATEGORY_NOTES[group.name]}</span>
              </h3>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-5">
                {group.cards.map((card) => (
                  <button
                    key={card.id}
                    type="button"
                    data-effect={card.id}
                    onClick={() => { choose(card); }}
                    onMouseEnter={() => { setHovered(card.id); }}
                    onMouseLeave={() => { setHovered((h) => (h === card.id ? null : h)); }}
                    onFocus={() => { setHovered(card.id); }}
                    onBlur={() => { setHovered((h) => (h === card.id ? null : h)); }}
                    title={card.blurb}
                    aria-label={`${card.name} — ${card.blurb}`}
                    className="ui-card group"
                  >
                    <span className="ui-card-ground overflow-hidden">
                      <EffectPreview
                        effect={card.effect}
                        active={hovered === card.id}
                        palette={palette}
                        media={media}
                        photoId={photoId}
                        autoplay={touch}
                      />
                    </span>
                    <span className="ui-card-label pb-0">{card.name}</span>
                    {/* A space between name and line, so the words shown read as the tile's name does (D-172). */}
                    {' '}
                    <span className="block truncate px-2 pb-1.5 text-[10.5px] text-ink-muted">{card.blurb}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
