import { useEffect, useRef, useState } from 'react';
import { ASPECTS, type Aspect } from '@/core/types';
import { FRAME_SIZES } from '@/export/sizes';
import { useEditor } from '@/state/store';
import { Icon } from '@/ui/mobile/Icon';

/**
 * The frame shape in one box (D-218), like a word processor's font box: the
 * shape drawn small, its ratio, and an arrow that says it opens. The owner:
 * "put the aspect ratio selection into a dropdown with a visible dropdown
 * icon". Five buttons in a row took about 210 pixels of the bar; the box
 * takes about 80, and the list it opens names each shape and where it is used,
 * as Export's sizes and the phone's Frame shape do (D-191).
 *
 * A listbox: the arrows move through the shapes, Enter or Space picks one,
 * Escape or a press outside closes it and gives focus back to the box.
 */
export function AspectPicker(): React.JSX.Element {
  const aspect = useEditor((s) => s.project.aspect);
  const setAspect = useEditor((s) => s.setAspect);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const open = place !== null;

  const close = (refocus: boolean): void => {
    setPlace(null);
    if (refocus) button.current?.focus();
  };
  const choose = (value: Aspect): void => {
    if (value !== aspect) setAspect(value);
    close(true);
  };

  // The chosen shape takes focus as the list opens; a press anywhere else closes it.
  useEffect(() => {
    if (!open) return undefined;
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    const away = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (list.current?.contains(target) !== true && button.current?.contains(target) !== true) close(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => { document.removeEventListener('pointerdown', away, true); };
  }, [open]);

  const keys = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const options = [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    const at = options.indexOf(document.activeElement as HTMLElement);
    const move = (to: number): void => { event.preventDefault(); options[(to + options.length) % options.length]?.focus(); };
    if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(options.length - 1);
    else if (event.key === 'Escape') { event.preventDefault(); close(true); }
    else if (event.key === 'Tab') close(false);
  };

  const name = FRAME_SIZES[aspect].name;
  return (
    <>
      <button
        ref={button}
        type="button"
        data-aspect-picker
        data-aspect={aspect}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Frame shape ${aspect}, ${name}. Change`}
        title={`Frame shape: ${name}, ${FRAME_SIZES[aspect].platforms}`}
        onClick={(event) => {
          if (open) { close(false); return; }
          const box = event.currentTarget.getBoundingClientRect();
          setPlace({ top: box.bottom + 6, left: box.left });
        }}
        onKeyDown={(event) => {
          if (open || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
          event.preventDefault();
          const box = event.currentTarget.getBoundingClientRect();
          setPlace({ top: box.bottom + 6, left: box.left });
        }}
        className="ui-field flex h-8 shrink-0 items-center gap-1.5 pl-2 pr-1.5 text-[12px] font-semibold text-ink tabular hover:border-[var(--c-ink-faint)]"
      >
        <ShapeMark aspect={aspect} size={14} strong />
        <span>{aspect}</span>
        <svg aria-hidden width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className={`text-ink-muted transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="M6 9.5l6 6 6-6" />
        </svg>
      </button>
      {place !== null && (
        <div
          ref={list}
          role="listbox"
          aria-label="Frame shape"
          data-aspect-list
          onKeyDown={keys}
          style={{ top: place.top, left: place.left }}
          className="glass ui-menu ui-menu--window fixed z-50 flex w-[300px] flex-col gap-0.5 p-1.5 text-[13px]"
        >
          {[...ASPECTS].reverse().map((value) => {
            const on = value === aspect;
            return (
              <div
                key={value}
                role="option"
                aria-selected={on}
                tabIndex={on ? 0 : -1}
                data-aspect-option={value}
                onClick={() => { choose(value); }}
                onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(value); } }}
                className={`ui-menu-item flex min-h-11 cursor-pointer items-center gap-3 px-2 py-1.5 outline-offset-[-2px] hover:bg-sunk ${on ? 'bg-sunk' : ''}`}
              >
                <span className="grid w-7 shrink-0 place-items-center"><ShapeMark aspect={value} size={22} strong={on} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold tabular">{value} <span className="font-normal text-ink-muted">· {FRAME_SIZES[value].name}</span></span>
                  <span className="block truncate text-[12px] text-ink-muted">{FRAME_SIZES[value].platforms}</span>
                </span>
                <span className="w-4 shrink-0">{on && <Icon name="check" size={16} />}</span>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

/** The shape itself, drawn to its ratio inside a square of `size`. */
function ShapeMark({ aspect, size, strong = false }: { readonly aspect: Aspect; readonly size: number; readonly strong?: boolean }): React.JSX.Element {
  const [w, h] = aspect.split(':').map(Number) as [number, number];
  return (
    <span
      aria-hidden
      className={`block shrink-0 rounded-[3px] border-[1.75px] ${strong ? 'border-ink' : 'border-ink-faint'}`}
      style={{ width: w >= h ? size : Math.round((size * w) / h), height: h >= w ? size : Math.round((size * h) / w) }}
    />
  );
}
