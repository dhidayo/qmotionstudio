import { useId, useRef } from 'react';
import { useWorkspace } from '@/state/workspace';
import { WORKSPACE_IDS, WORKSPACES, type WorkspaceId } from '@/templates/workspaces';
import { chooseWorkspace } from '@/ui/onboarding/chooseWorkspace';
import { SideScroll } from './SideScroll';

/**
 * Purpose (D-150): what the designs are for — Social, Business, News or All —
 * as one slim row above the picture.
 *
 * "Purpose should take small space at the top of canvas; and selected item
 * should also be deep blue; and only one row for all things." It replaces the
 * first-visit question and the switch in the library (D-149): the choice is
 * always in view, Social is chosen until the person picks another, and one tap
 * changes the library at once. Nothing the person has made is touched.
 *
 * A radio group: a screen reader says which is on; the arrow keys move along
 * it and Enter, Space or a click chooses.
 *
 * At 320 pixels the row was centred wider than the screen and cut off at both
 * ends (D-193). The chips are slimmer under 380 pixels, so all four fit, and
 * where they still do not (larger text, say) the row scrolls sideways, its
 * clipped edge fading under an arrow, and never off the left of the screen.
 */
export function PurposeBar({ variant }: { variant: 'wide' | 'phone' }): React.JSX.Element {
  const current = useWorkspace();
  const labelId = useId();
  const parts = useRef<(HTMLButtonElement | null)[]>([]);
  const phone = variant === 'phone';

  const move = (from: number, step: number | 'first' | 'last'): void => {
    const count = WORKSPACE_IDS.length;
    const to = step === 'first' ? 0 : step === 'last' ? count - 1 : (from + step + count) % count;
    parts.current[to]?.focus();
  };

  const chips = WORKSPACE_IDS.map((id: WorkspaceId, index) => {
    const on = id === current;
    return (
      <button
        key={id}
        ref={(el) => { parts.current[index] = el; }}
        type="button"
        role="radio"
        aria-checked={on}
        tabIndex={on ? 0 : -1}
        data-workspace={id}
        title={WORKSPACES[id].line}
        onClick={() => { chooseWorkspace(id); }}
        onKeyDown={(event) => {
          // Space chooses, as on any button — not play or pause in the preview.
          if (event.key === ' ') { event.stopPropagation(); return; }
          const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
            : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1
            : event.key === 'Home' ? 'first' : event.key === 'End' ? 'last' : null;
          if (step === null) return;
          event.preventDefault();
          event.stopPropagation();
          move(index, step);
        }}
        className={`ui-chip ui-chip--pick shrink-0 whitespace-nowrap ${on ? 'chip-on' : 'text-ink-muted'} ${phone ? 'h-8 px-3 text-[14px] @max-[379px]:px-2.5 @max-[379px]:text-[13px]' : 'h-7 px-3.5 text-[12px]'}`}
      >
        {WORKSPACES[id].short}
      </button>
    );
  });

  return (
    <div
      data-purpose-bar
      data-tour="purpose"
      // On a phone the chips are the owner's 44px (D-179) and the bar loses its own padding for them, so it is no taller.
      // On a phone the bar is a container: its chips slim down by the bar's own width, upright or in the column sideways.
      className={`flex shrink-0 items-center justify-center gap-2 ${phone ? '@container px-3 py-0 max-[379px]:gap-1.5 max-[379px]:px-2' : 'px-4 py-2'}`}
    >
      {/* Narrower than a 320-pixel screen, the word gives the chips its room; a screen reader still hears it. */}
      <span id={labelId} className={`shrink-0 text-[12px] font-semibold text-ink-muted ${phone ? '@max-[310px]:sr-only' : ''}`}>Purpose</span>
      {phone ? (
        <SideScroll className="gap-1" rowProps={{ role: 'radiogroup', 'aria-labelledby': labelId, 'data-purpose-row': '' }}>{chips}</SideScroll>
      ) : (
        // Wider, the row stays whole and the hint after it gives way (D-150).
        <div role="radiogroup" aria-labelledby={labelId} className="flex shrink-0 gap-1">{chips}</div>
      )}
      {!phone && (
        <span data-purpose-hint className="hidden min-w-0 truncate text-[12px] text-ink-faint lg:block">
          {WORKSPACES[current].line}
        </span>
      )}
    </div>
  );
}
