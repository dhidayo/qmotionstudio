import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import * as actions from '@/document/actions';
import { PACES, PACE_RANGE, lengthAtSpeed, paceName, playsFor, readPace } from '@/document/select/pace';
import { totalDurationMs } from '@/document/select/timeline';
import { useEntitlements } from '@/entitlements';
import { useEditor } from '@/state/store';
import { BottomSheet } from '@/ui/mobile/BottomSheet';
import { Icon } from '@/ui/mobile/Icon';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';

/**
 * Pace, beside Play (D-183).
 *
 * The owner: "the transitions are too fast … before user understands the
 * element in focus, it goes to another. Can you please add a function to allow
 * user define the speed? Make it clear and make it easy for users to do this."
 *
 * One tap from Play, where someone watching it go by too fast already is: a
 * pill that says the pace in a word ("Pace: Steady"), opening a small window
 * on a computer and a sheet on a phone. Three named paces, each with what it
 * feels like and how long the video or design then plays, and a slider for
 * anything between. It sets every scene of a video, or the image's design;
 * the Motion tab's Speed is still there for one scene, and where scenes
 * differ the pill says "Mixed".
 */
export function PaceButton({ phone = false }: { phone?: boolean }): React.JSX.Element {
  const scenes = useEditor((s) => s.project.scenes);
  const reading = readPace(scenes);
  const [open, setOpen] = useState<DOMRect | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const name = paceName(reading);
  return (
    <>
      <button
        ref={button}
        type="button"
        data-pace-button
        aria-haspopup="dialog"
        aria-expanded={open !== null}
        aria-label={`Pace: ${name}`}
        title="How long each photo stays in focus"
        onClick={(event) => { setOpen(open ? null : event.currentTarget.getBoundingClientRect()); }}
        // 44px to the finger on a phone (D-169), around a slimmer pill.
        className={phone ? 'group flex h-11 shrink-0 items-center' : 'ui-chip h-7 shrink-0 gap-1 px-2.5 text-[12px]'}
      >
        {phone ? (
          // The dial says "pace" where the line has no room for the word.
          <span className="ui-chip h-9 gap-1 px-2.5 text-[12px] font-medium group-active:bg-panel-alt">
            <Icon name="pace" size={16} />
            <span data-pace-name>{name}</span>
          </span>
        ) : (
          <>
            <Icon name="pace" size={14} />
            <span className="text-ink-muted">Pace:</span>
            <span className="font-medium" data-pace-name>{name}</span>
            <Icon name="down" size={12} />
          </>
        )}
      </button>
      {open && (phone
        ? <BottomSheet title="Pace" onClose={() => { setOpen(null); }}><PaceChoices phone /></BottomSheet>
        : <PaceWindow anchor={button} at={open} onClose={() => { setOpen(null); button.current?.focus({ preventScroll: true }); }} />)}
    </>
  );
}

/** The window on a computer: over the button, or under it where there is no room above. */
function PaceWindow({ anchor, at, onClose }: {
  anchor: React.RefObject<HTMLButtonElement>;
  at: DOMRect;
  onClose: () => void;
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<React.CSSProperties>({ left: at.left, top: at.bottom + 6 });
  useDialogFocus(box, { onEscape: onClose });

  // Placed before it is drawn, so it never shows in the wrong spot (and focus can go in at once).
  useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0;
    const w = box.current?.offsetWidth ?? 0;
    const left = Math.max(8, Math.min(at.left, window.innerWidth - w - 8));
    const above = at.top - h - 6;
    setPlace(above >= 8 ? { left, top: above } : { left, top: Math.min(at.bottom + 6, window.innerHeight - h - 8) });
  }, [at]);

  // A press anywhere else closes it, and goes on to do what it was for.
  useEffect(() => {
    const away = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target && (box.current?.contains(target) || anchor.current?.contains(target))) return;
      onClose();
    };
    document.addEventListener('pointerdown', away, true);
    return () => { document.removeEventListener('pointerdown', away, true); };
  }, [anchor, onClose]);

  return (
    <div
      ref={box}
      role="dialog"
      aria-label="Pace"
      data-pace-window
      // The shared popover (D-179): frosted, its own shadow, fading in.
      className="glass ui-menu ui-menu--window fixed z-50 flex w-[300px] flex-col p-2 text-[13px]"
      style={place}
    >
      <PaceChoices phone={false} />
    </div>
  );
}

function PaceChoices({ phone }: { phone: boolean }): React.JSX.Element {
  const project = useEditor((s) => s.project);
  const dispatch = useEditor((s) => s.dispatch);
  const endInteraction = useEditor((s) => s.endInteraction);
  const { tier, limits } = useEntitlements(project.mode);
  const reading = readPace(project.scenes);
  const video = project.mode === 'motionAd';
  const group = useId();
  const sliderId = useId();
  const speed = reading.kind === 'mixed' ? null : reading.speed;
  const nowMs = totalDurationMs(project);
  const capped = tier === 'free' && nowMs > limits.maxDurationMs;
  const what = video ? 'every scene of this video' : 'this design';
  // On a computer, focus opens on the pace chosen (or the first), as a group of choices does; the window keeps
  // it inside (D-169). A phone's sheet takes focus itself, as every sheet does.
  const choices = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (phone) return;
    const box = choices.current;
    (box?.querySelector<HTMLInputElement>('input[type="radio"]:checked') ?? box?.querySelector<HTMLInputElement>('input'))?.focus();
  }, [phone]);

  return (
    <div ref={choices} className={`flex flex-col gap-2 ${phone ? 'px-4 pb-4 text-[14px]' : 'px-1 pb-1'}`} data-pace-choices>
      {!phone && <p className="ui-dialog-title m-0 px-1 pt-1">Pace</p>}
      <p className="ui-dialog-note m-0 px-1">How long each photo stays in focus, for {what}.</p>
      {reading.kind === 'mixed' && (
        <p className="m-0 rounded-md bg-sunk px-2.5 py-2 text-[12px] text-ink-muted" data-pace-mixed>
          Your scenes play at different speeds. Choosing a pace sets them all.
        </p>
      )}

      <div role="radiogroup" aria-labelledby={`${group}-label`} className="flex flex-col gap-1">
        <span id={`${group}-label`} className="sr-only">Pace</span>
        {PACES.map((pace) => {
          const chosen = reading.kind === 'preset' && reading.pace.id === pace.id;
          const ms = lengthAtSpeed(project, pace.speed);
          return (
            <label
              key={pace.id}
              data-pace-option={pace.id}
              className={`ui-menu-item relative flex min-h-11 cursor-pointer items-center gap-3 px-2.5 py-1.5 hover:bg-sunk has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--c-accent)] ${chosen ? 'bg-accent-soft' : ''}`}
            >
              {/* The real radio covers the whole row, so the row is the target (44px on a phone); the dot is drawn. */}
              <input
                type="radio"
                name={group}
                checked={chosen}
                onChange={() => { dispatch(actions.setPace(pace.speed)); }}
                className="absolute inset-0 m-0 size-full cursor-pointer opacity-0"
              />
              <span aria-hidden className={`grid size-4 shrink-0 place-items-center rounded-full border ${chosen ? 'border-accent' : 'border-edge-strong'}`}>
                {chosen && <span className="size-2 rounded-full bg-accent" />}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="font-semibold">{pace.name}</span>
                <span className="text-[12px] text-ink-muted">{pace.note}</span>
              </span>
              <span className="ml-auto flex shrink-0 flex-col items-end">
                <span className="tabular text-[12px] text-ink-muted" data-pace-length>Plays in {playsFor(ms)}</span>
                {tier === 'free' && ms > limits.maxDurationMs && (
                  <span className="text-[11px] text-pro" data-pace-over>Past the free {Math.round(limits.maxDurationMs / 1000)}s</span>
                )}
              </span>
            </label>
          );
        })}
      </div>

      <div className="flex flex-col gap-1 border-t border-edge px-1 pt-2" data-pace-custom>
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor={sliderId} className="font-medium">
            Custom{reading.kind === 'custom' && <span className="sr-only"> (chosen)</span>}
          </label>
          <span className="tabular text-[12px] text-ink-muted" data-pace-readout>
            {speed === null ? 'Scenes differ' : `${speed.toFixed(2)}×`} · plays in {playsFor(nowMs)}
          </span>
        </div>
        <input
          id={sliderId}
          type="range"
          min={PACE_RANGE.min}
          max={PACE_RANGE.max}
          step={PACE_RANGE.step}
          value={speed ?? 1}
          aria-valuetext={speed === null ? 'Scenes differ' : `${speed.toFixed(2)} times, plays in ${playsFor(nowMs)}`}
          onChange={(e) => { dispatch(actions.setPace(Number(e.target.value), { drag: true })); }}
          onPointerUp={endInteraction}
          onKeyUp={endInteraction}
          className={`w-full accent-[var(--c-accent)] ${phone ? 'h-11' : 'h-5'}`}
          data-pace-slider
        />
        <div className="flex justify-between text-[11px] text-ink-faint" aria-hidden>
          <span>Slower</span>
          <span>Faster</span>
        </div>
      </div>

      {capped && (
        <p className="m-0 rounded-md bg-pro-soft px-2.5 py-2 text-[12px] text-pro" data-pace-capped>
          At this pace it plays {playsFor(nowMs)}. Free exports stop at {Math.round(limits.maxDurationMs / 1000)}s.
        </p>
      )}
    </div>
  );
}
