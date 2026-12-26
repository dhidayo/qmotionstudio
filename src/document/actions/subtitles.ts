import type { Action } from './index';
import type { Project, SubtitleLine, Subtitles } from '../types';
import { DEFAULT_SUBTITLES, SUBTITLE_LIMITS, readSubtitles, replaceInRange } from '@/subtitles/lines';
import { retimeWords, scaleWords } from '@/subtitles/words';

/**
 * Subtitles (D-239): every change to them is an action like any other, so it
 * is saved, undone and redone with the rest of the design. Kept in a file of
 * its own beside index.ts.
 */

const MIN_LINE_MS = 200;

function withSubtitles(project: Project, next: Subtitles | null): Project {
  if (next === null || next.lines.length === 0) {
    if (project.subtitles === undefined) return project;
    const { subtitles: _old, ...rest } = project;
    return { ...rest, updatedAt: Date.now() };
  }
  return { ...project, subtitles: next, updatedAt: Date.now() };
}

/** Changes the subtitles that are there; nothing when there are none. */
function change(project: Project, edit: (current: Subtitles) => Subtitles | null): Project {
  const current = readSubtitles(project);
  if (current === null) return project;
  const next = edit(current);
  // Nothing changed: the same project, so no step is added to the history.
  return next === current ? project : withSubtitles(project, next);
}

/** New lines for a stretch of the design, in place of any already there. */
export function addSubtitleLines(fresh: readonly SubtitleLine[], rangeStartMs: number, rangeEndMs: number, language: string | null): Action {
  return {
    label: 'Add subtitles',
    apply: (project) => {
      if (project.mode !== 'motionAd') return project;
      const current = readSubtitles(project);
      const lines = replaceInRange(current?.lines ?? [], fresh, rangeStartMs, rangeEndMs);
      if (lines.length === 0) return withSubtitles(project, null);
      const base = current ?? { ...DEFAULT_SUBTITLES, lines: [] };
      const { language: _old, ...rest } = base;
      return withSubtitles(project, { ...rest, lines, shown: true, ...(language === null ? (base.language === undefined ? {} : { language: base.language }) : { language }) });
    },
  };
}

/**
 * A line's words, as typed. Its word times (D-243) follow: words left alone
 * keep theirs, and new ones share the time around them.
 */
export function setSubtitleText(id: string, text: string): Action {
  return {
    label: 'Edit subtitle',
    coalesceKey: `subtitle-text:${id}`,
    apply: (project) => change(project, (current) => {
      const words = text.replace(/\s*\n\s*/g, ' ').slice(0, SUBTITLE_LIMITS.maxText);
      if (!current.lines.some((line) => line.id === id && line.text !== words)) return current;
      return {
        ...current,
        lines: current.lines.map((line) => {
          if (line.id !== id) return line;
          if (line.words === undefined) return { ...line, text: words };
          return { ...line, text: words, words: retimeWords(line.words, words, line) };
        }),
      };
    }),
  };
}

/** A line's start or end, kept at least a fifth of a second long and in time order. */
export function setSubtitleTime(id: string, edge: 'start' | 'end', ms: number): Action {
  return {
    label: 'Change subtitle timing',
    coalesceKey: `subtitle-${edge}:${id}`,
    apply: (project) => change(project, (current) => {
      const line = current.lines.find((each) => each.id === id);
      if (line === undefined || !Number.isFinite(ms)) return current;
      const at = Math.max(0, Math.round(ms));
      const next = edge === 'start'
        ? { ...line, startMs: Math.min(at, line.endMs - MIN_LINE_MS) }
        : { ...line, endMs: Math.max(at, line.startMs + MIN_LINE_MS) };
      if (next.startMs < 0 || (next.startMs === line.startMs && next.endMs === line.endMs)) return current;
      // The words move and stretch with their line (D-243).
      const moved = line.words === undefined ? next : { ...next, words: scaleWords(line.words, line, next) };
      const lines = current.lines.map((each) => (each.id === id ? moved : each)).sort((a, b) => a.startMs - b.startMs);
      return { ...current, lines };
    }),
  };
}

export function deleteSubtitleLine(id: string): Action {
  return {
    label: 'Delete subtitle',
    apply: (project) => change(project, (current) => ({ ...current, lines: current.lines.filter((line) => line.id !== id) })),
  };
}

export function setSubtitlesShown(shown: boolean): Action {
  return {
    label: shown ? 'Show subtitles' : 'Hide subtitles',
    apply: (project) => change(project, (current) => (current.shown === shown ? current : { ...current, shown })),
  };
}

export function setSubtitlesStyle(style: Partial<Pick<Subtitles, 'look' | 'place' | 'size'>>): Action {
  return {
    label: 'Change subtitle style',
    apply: (project) => change(project, (current) => {
      const next = { ...current, ...style };
      return next.look === current.look && next.place === current.place && next.size === current.size ? current : next;
    }),
  };
}

export function removeSubtitles(): Action {
  return { label: 'Remove subtitles', apply: (project) => withSubtitles(project, null) };
}
