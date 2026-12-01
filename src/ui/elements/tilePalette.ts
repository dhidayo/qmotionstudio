import { useMemo } from 'react';
import type { Palette } from '@/core/types';
import { useEditor, type Theme } from '@/state/store';

/**
 * The colours an element's tile is drawn in (D-178).
 *
 * The tiles were drawn in the open design's look: a dark design put a wall of
 * navy squares with cyan shapes in the middle of a calm studio, and a white
 * shape on a white look vanished. "The work area shouldn't be distracting."
 * Now every tile sits on the cards' neutral ground and the shape, sticker or
 * number is drawn in the studio's ink — a sticker that has colours of its own
 * keeps them. Once on the design an element takes the look's colours, as it
 * always did; the tile shows its form, the design shows its colour.
 *
 * Read from the studio's tokens, so it follows light and dark. The canvas
 * needs real colours, not `var()`, so they are read once per theme.
 */

/** The studio's own values (DESIGN.md), should a token not be there to read. */
const FALLBACKS: Readonly<Record<Theme, Palette>> = {
  light: { bg: '#efeeeb', surface: '#fdfdfc', ink: '#1c1b1a', inkMuted: '#53504c', accent: '#1c1b1a' },
  dark: { bg: '#2a2928', surface: '#201f1e', ink: '#f2f1ee', inkMuted: '#c3c0bb', accent: '#f2f1ee' },
};

function read(theme: Theme): Palette {
  const fallback = FALLBACKS[theme];
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback;
  const style = getComputedStyle(document.documentElement);
  const token = (name: string, otherwise: string): string => {
    const value = style.getPropertyValue(name).trim();
    return value.length > 0 ? value : otherwise;
  };
  const ink = token('--c-ink', fallback.ink);
  return {
    bg: token('--card-ground', fallback.bg),
    surface: token('--c-panel', fallback.surface),
    ink,
    inkMuted: token('--c-ink-muted', fallback.inkMuted),
    accent: ink,
  };
}

/** The neutral palette element tiles are drawn in, re-read when the theme changes. */
export function useTilePalette(): Palette {
  // Read again when the theme changes: it re-points the tokens read here.
  const theme = useEditor((s) => s.theme);
  return useMemo(() => read(theme), [theme]);
}
