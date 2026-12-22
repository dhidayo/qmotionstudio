import type { Project } from '@/document/types';
import { isShareTargetId, type ShareTargetId } from './targets';

/**
 * The caption helper's words (D-225): the caption itself is the project's
 * (D-191), saved with the design; the hashtags and the platform last chosen
 * are remembered for each design on this device only.
 */

/**
 * Hashtags as typed — "launch, #NewIn summer" — as tags: one per word, with
 * or without its #, split at spaces, commas and #; nothing kept but letters,
 * digits and underscores; each once whatever its capitals, in the order typed.
 */
export function hashtagsFrom(typed: string): readonly string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of typed.split(/[\s,#]+/u)) {
    const word = part.replace(/[^\p{L}\p{N}_]/gu, '');
    if (word === '') continue;
    const key = word.toLocaleLowerCase('en-GB');
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(`#${word}`);
  }
  return tags;
}

/** The words posted: the caption, then a blank line, then the hashtags, either alone where the other is empty. */
export function composeCaption(caption: string, hashtags: readonly string[]): string {
  const words = caption.trim();
  const tags = hashtags.join(' ');
  if (tags === '') return words;
  return words === '' ? tags : `${words}\n\n${tags}`;
}

/**
 * The words the person wrote on the design, to start a caption from: each
 * text they typed into a design's slots, scene by scene, then each text
 * layer they added, in time order. A design's own sample words are left out:
 * they were never the person's. Each once, a line each.
 */
export function designWords(project: Project): string {
  const lines: string[] = [];
  const add = (text: string): void => {
    const line = text.replace(/\s+/gu, ' ').trim();
    if (line !== '' && !lines.includes(line)) lines.push(line);
  };
  for (const scene of project.scenes) for (const text of Object.values(scene.inputs.texts)) add(text);
  const texts = [...project.overlays].sort((a, b) => a.startMs - b.startMs);
  for (const overlay of texts) if (overlay.content.kind === 'text') add(overlay.content.text);
  return lines.join('\n');
}

// ── Remembered on this device ───────────────────────────────────────────────

export type ShareMemory = { readonly target: ShareTargetId | null; readonly hashtags: string };

const KEY = 'ms.share';
/** The designs remembered; the oldest is let go past this. */
const KEEP = 50;
const EMPTY: ShareMemory = { target: null, hashtags: '' };

type Stored = Record<string, { target?: unknown; hashtags?: unknown; at?: unknown }>;

function readAll(): Stored {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw === null ? {} : JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Stored : {};
  } catch {
    return {};
  }
}

/** The platform and hashtags last used for this design on this device. */
export function rememberedShare(projectId: string): ShareMemory {
  const entry = readAll()[projectId];
  if (entry === undefined) return EMPTY;
  return {
    target: isShareTargetId(entry.target) ? entry.target : null,
    hashtags: typeof entry.hashtags === 'string' ? entry.hashtags : '',
  };
}

/** Kept for this design on this device; a browser that refuses storage changes nothing that matters. */
export function rememberShare(projectId: string, memory: ShareMemory, now = Date.now()): void {
  try {
    const all = readAll();
    all[projectId] = { target: memory.target, hashtags: memory.hashtags, at: now };
    const kept = Object.entries(all)
      .sort(([, a], [, b]) => (typeof b.at === 'number' ? b.at : 0) - (typeof a.at === 'number' ? a.at : 0))
      .slice(0, KEEP);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Private browsing or storage turned off: the choice simply is not remembered.
  }
}
