import type { Project } from '@/document/types';
import type { ElementEffectDef, FrameCategory, FrameEffectDef } from '@/core/effects/types';
import type { StickerCategory, StickerDef } from '@/core/stickers/types';
import { elementEffect, frameEffect } from '@/core/effects/catalog';
import { stickerDef } from '@/core/stickers/catalog';

/**
 * The effects' and stickers' drawing code, fetched when a design first needs
 * it (D-180), the way the templates' is (D-029).
 *
 * The catalogues (src/core/effects/catalog.ts, src/core/stickers/catalog.ts)
 * ship with the editor and say everything but how to draw: the library, the
 * pickers, the timeline and the inspector read them at once. The drawing is
 * one download per category — four of frame effects, one of element effects,
 * four of stickers — so a design with snow fetches the weather and nothing
 * else.
 *
 * Load before drawing. Whatever draws a picture — the artboard, a library
 * preview, a picker tile, the export worker, a still — first asks whether the
 * art its document uses is here (`artReady`), and if not, fetches it
 * (`loadArtFor`) and draws once it has arrived; never a frame without it. Art
 * already here draws in the same frame. The renderer reads it synchronously
 * (`frameArt`, `elementArt`, `stickerArt`) and, asked for art that has not
 * arrived, draws nothing for it and counts the miss — which the tests hold at
 * zero.
 *
 * A failed download is kept, not retried, as for the editor's other parts
 * (src/ui/shell/lazyPart.ts): Chrome remembers a module that failed, so only
 * a reload can fetch it again (D-171). Whoever asked says so, with Reload.
 */

export type ArtGroup =
  | 'atmosphere' | 'light' | 'camera' | 'stylize'
  | 'element'
  | 'social' | 'reactions' | 'badges' | 'pointers';

export const ART_GROUPS: readonly ArtGroup[] = [
  'atmosphere', 'light', 'camera', 'stylize', 'element', 'social', 'reactions', 'badges', 'pointers',
];

/** The frame effects' groups, and the stickers', in the order their pickers list them. */
export const EFFECT_ART: readonly ArtGroup[] = ['atmosphere', 'light', 'camera', 'stylize', 'element'];
export const STICKER_ART: readonly ArtGroup[] = ['social', 'reactions', 'badges', 'pointers'];

const FRAME_GROUP: Readonly<Record<FrameCategory, ArtGroup>> = {
  Atmosphere: 'atmosphere', Light: 'light', Camera: 'camera', Stylize: 'stylize',
};

const STICKER_GROUP: Readonly<Record<StickerCategory, ArtGroup>> = {
  Social: 'social', Reactions: 'reactions', Badges: 'badges', Pointers: 'pointers',
};

const frames = new Map<string, FrameEffectDef>();
const elements = new Map<string, ElementEffectDef>();
const stickers = new Map<string, StickerDef>();

function keep<T extends { readonly id: string }>(into: Map<string, T>, defs: readonly T[]): void {
  for (const def of defs) into.set(def.id, def);
}

/** One dynamic import per group, so each is a download of its own. */
const IMPORTS: Readonly<Record<ArtGroup, () => Promise<void>>> = {
  atmosphere: async () => { keep(frames, (await import('@/core/effects/frame/atmosphere')).ATMOSPHERE); },
  light: async () => { keep(frames, (await import('@/core/effects/frame/light')).LIGHT); },
  camera: async () => { keep(frames, (await import('@/core/effects/frame/camera')).CAMERA); },
  stylize: async () => { keep(frames, (await import('@/core/effects/frame/stylize')).STYLIZE); },
  element: async () => { keep(elements, (await import('@/core/effects/element')).ELEMENT_EFFECTS); },
  social: async () => { keep(stickers, (await import('@/core/stickers/social')).SOCIAL); },
  reactions: async () => { keep(stickers, (await import('@/core/stickers/reactions')).REACTIONS); },
  badges: async () => { keep(stickers, (await import('@/core/stickers/badges')).BADGES); },
  pointers: async () => { keep(stickers, (await import('@/core/stickers/pointers')).POINTERS); },
};

const arrived = new Set<ArtGroup>();
const pending = new Map<ArtGroup, Promise<void>>();

/** Starts the group's download, if it has not started; resolves once it is here. */
export function loadArtGroup(group: ArtGroup): Promise<void> {
  let loading = pending.get(group);
  if (loading === undefined) {
    loading = IMPORTS[group]().then(() => { arrived.add(group); });
    pending.set(group, loading);
  }
  return loading;
}

export function artGroupLoaded(group: ArtGroup): boolean {
  return arrived.has(group);
}

export function loadArt(groups: readonly ArtGroup[]): Promise<void> {
  if (groups.every((group) => arrived.has(group))) return Promise.resolve();
  return Promise.all(groups.map(loadArtGroup)).then(() => undefined);
}

/** Every group. For the scripts and tests that draw the whole library, and the idle prefetch. */
export function loadAllArt(): Promise<void> {
  return loadArt(ART_GROUPS);
}

// ── Which art a document draws ─────────────────────────────────────────────

/** The group holding a frame effect's drawing, or undefined for an id this build does not know. */
export function frameArtGroup(id: string): ArtGroup | undefined {
  const info = frameEffect(id);
  return info === undefined ? undefined : FRAME_GROUP[info.category];
}

export function elementArtGroup(id: string): ArtGroup | undefined {
  return elementEffect(id) === undefined ? undefined : 'element';
}

export function stickerArtGroup(id: string): ArtGroup | undefined {
  const info = stickerDef(id);
  return info === undefined ? undefined : STICKER_GROUP[info.category];
}

const groupsCache = new WeakMap<Project, readonly ArtGroup[]>();

/**
 * Every group a project's pictures draw with: its timeline effects, each
 * scene's effects and its elements' effects, and its overlays' effects and
 * stickers. Cached on the project, which is immutable, so the artboard can
 * ask every frame.
 */
export function artGroupsIn(project: Project): readonly ArtGroup[] {
  const hit = groupsCache.get(project);
  if (hit) return hit;
  const groups = new Set<ArtGroup>();
  const add = (group: ArtGroup | undefined): void => { if (group !== undefined) groups.add(group); };
  for (const clip of project.effects ?? []) add(frameArtGroup(clip.effectId));
  for (const scene of project.scenes) {
    for (const clip of scene.inputs.effects ?? []) add(frameArtGroup(clip.effectId));
    for (const list of Object.values(scene.inputs.elementEffects ?? {})) {
      for (const effect of list) add(elementArtGroup(effect.effectId));
    }
  }
  for (const overlay of project.overlays) {
    for (const effect of overlay.effects ?? []) add(elementArtGroup(effect.effectId));
    if (overlay.content.kind === 'sticker') add(stickerArtGroup(overlay.content.sticker));
  }
  const list = ART_GROUPS.filter((group) => groups.has(group));
  groupsCache.set(project, list);
  return list;
}

/** Whether everything the project draws with is here, so a frame of it can be drawn now. */
export function artReady(project: Project): boolean {
  return artGroupsIn(project).every((group) => arrived.has(group));
}

/** Fetches whatever the project draws with that is not here yet. */
export function loadArtFor(project: Project): Promise<void> {
  return loadArt(artGroupsIn(project));
}

// ── For the renderer ────────────────────────────────────────────────────────

let misses = 0;
const said = new Set<string>();

function missed(id: string): void {
  misses += 1;
  if (said.has(id)) return;
  said.add(id);
  // §16: a frame drawn without a part is a fault in whoever drew it, not a state to pass over.
  console.error(`"${id}" was drawn before its art had arrived; it was left out of the frame. Whatever draws must wait for loadArtFor (D-180).`);
}

/**
 * A frame effect's drawing, or undefined. Undefined for an id this build does
 * not know (a project from a newer version: draws nothing, as before), and —
 * counted as a miss — for one whose art has not arrived.
 */
export function frameArt(id: string): FrameEffectDef | undefined {
  const art = frames.get(id);
  if (art === undefined && frameEffect(id) !== undefined) missed(id);
  return art;
}

export function elementArt(id: string): ElementEffectDef | undefined {
  const art = elements.get(id);
  if (art === undefined && elementEffect(id) !== undefined) missed(id);
  return art;
}

export function stickerArt(id: string): StickerDef | undefined {
  const art = stickers.get(id);
  if (art === undefined && stickerDef(id) !== undefined) missed(id);
  return art;
}

/** How many times the renderer was asked to draw art that had not arrived. Zero, always; the tests check. */
export function artMisses(): number {
  return misses;
}
