import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

/**
 * A Home card's menu (D-234): "All designs seems to be final on that
 * dashboard … users will like to also have the options beyond just clicking
 * and viewing." Open, and Move to Bin, without going into the studio.
 *
 * The same keyboard and focus behaviour as the menu on the Designs page: the
 * arrows move, Home and End jump, Escape closes it and focus goes back to the
 * button; Tab or a press elsewhere closes it too.
 */
export function DesignMenu({ name, href, onBin }: {
  readonly name: string;
  readonly href: string;
  readonly onBin: () => Promise<void>;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  }, []);

  // Opens towards the side with room: a card in a phone's left column has too little to its left.
  const [start, setStart] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    const rect = button.current?.getBoundingClientRect();
    const width = menu.current?.offsetWidth ?? 0;
    setStart(rect !== undefined && rect.right - width < 8);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target !== null && (menu.current?.contains(target) === true || button.current?.contains(target) === true)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => { document.removeEventListener('pointerdown', away, true); };
  }, [open]);

  const onKey = (event: React.KeyboardEvent): void => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const move = (to: number): void => { event.preventDefault(); items[(to + items.length) % items.length]?.focus(); };
    if (event.key === 'Escape') { event.preventDefault(); close(true); }
    else if (event.key === 'Tab') close(false);
    else if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(items.length - 1);
  };

  return (
    <div className="dash-menu-wrap">
      <button
        ref={button}
        type="button"
        className="dash-menu-button"
        aria-label={`More for ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={busy}
        data-home-menu-button
        onClick={() => { setOpen((o) => !o); }}
        onKeyDown={(event) => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setOpen(true); } }}
      >
        <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5.5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="18.5" cy="12" r="1.7" />
        </svg>
      </button>
      {open && (
        <div ref={menu} id={menuId} role="menu" aria-label={name} className={`ui-menu glass dash-menu${start ? ' dash-menu--start' : ''}`} onKeyDown={onKey} data-home-menu>
          <a role="menuitem" className="ui-menu-item dash-menu-item" href={href} data-home-action="open">Open</a>
          <div role="separator" className="ui-menu-rule dash-menu-rule" />
          <button
            type="button"
            role="menuitem"
            className="ui-menu-item dash-menu-item"
            data-danger=""
            data-home-action="bin"
            onClick={() => {
              close(true);
              setBusy(true);
              void onBin().finally(() => { setBusy(false); });
            }}
          >
            Move to Bin
          </button>
        </div>
      )}
    </div>
  );
}
