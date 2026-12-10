/**
 * The on-screen keyboard's height, as `--keyboard-inset` on the page (D-193).
 *
 * Safari, and Chrome unless told otherwise, lay the keyboard over the page
 * rather than shrinking it, so a sheet or window pinned to the foot of the
 * screen sat behind the keys while a caption or a line of text was typed. The
 * visual viewport is what is left above the keyboard; the gap between its foot
 * and the window's is the keyboard. Every window and sheet stands on that
 * (`.scrim.fixed` in index.css), and the field being typed in is brought back
 * into view as the keyboard rises.
 *
 * Counted only while a field has the focus and the page is not pinch-zoomed:
 * a zoomed page has a smaller visual viewport too, and that is not a keyboard.
 */

export type ViewportReading = {
  readonly layoutHeight: number;
  readonly visualHeight: number;
  readonly visualTop: number;
  readonly scale: number;
  readonly typing: boolean;
};

/** Smaller gaps are the browser's own bars coming and going, not a keyboard. */
const LEAST_KEYBOARD = 80;

export function keyboardInset(reading: ViewportReading): number {
  if (!reading.typing || Math.abs(reading.scale - 1) > 0.01) return 0;
  const gap = reading.layoutHeight - (reading.visualTop + reading.visualHeight);
  return gap >= LEAST_KEYBOARD ? Math.round(gap) : 0;
}

function typingIn(element: Element | null): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  return element instanceof HTMLInputElement
    && !['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'].includes(element.type);
}

/** Starts watching; returns the function that stops. Safe where there is no visual viewport. */
export function watchKeyboardInset(win: Window = window): () => void {
  const viewport = win.visualViewport;
  if (!viewport) return () => undefined;
  const root = win.document.documentElement;
  let shown = 0;
  const update = (): void => {
    const focused = win.document.activeElement;
    const inset = keyboardInset({
      layoutHeight: win.innerHeight,
      visualHeight: viewport.height,
      visualTop: viewport.offsetTop,
      scale: viewport.scale,
      typing: typingIn(focused),
    });
    if (inset === shown) return;
    shown = inset;
    if (inset > 0) root.style.setProperty('--keyboard-inset', `${inset}px`);
    else root.style.removeProperty('--keyboard-inset');
    // Once the window has moved up, the field goes back into view inside it.
    if (inset > 0 && typingIn(focused)) win.requestAnimationFrame(() => { focused.scrollIntoView({ block: 'nearest' }); });
  };
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  win.document.addEventListener('focusin', update);
  win.document.addEventListener('focusout', update);
  update();
  return () => {
    viewport.removeEventListener('resize', update);
    viewport.removeEventListener('scroll', update);
    win.document.removeEventListener('focusin', update);
    win.document.removeEventListener('focusout', update);
    root.style.removeProperty('--keyboard-inset');
  };
}
