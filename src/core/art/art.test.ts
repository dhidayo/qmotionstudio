import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Palette, Size } from '@/core/types';
import type { Overlay, OverlayContent, Project } from '@/document/types';
import { createProject } from '@/document/defaults';
import { makeStickerContent } from '@/document/elements';
import { recorder, type Call } from '@/core/test/recorder';
import { ATMOSPHERE } from '@/core/effects/frame/atmosphere';
import { LIGHT } from '@/core/effects/frame/light';
import { CAMERA } from '@/core/effects/frame/camera';
import { STYLIZE } from '@/core/effects/frame/stylize';
import { ELEMENT_EFFECTS as ELEMENT_ART } from '@/core/effects/element';
import { SOCIAL } from '@/core/stickers/social';
import { REACTIONS } from '@/core/stickers/reactions';
import { BADGES } from '@/core/stickers/badges';
import { POINTERS } from '@/core/stickers/pointers';
import { ELEMENT_EFFECTS, FRAME_EFFECTS } from '@/core/effects/catalog';
import { STICKERS } from '@/core/stickers/catalog';
import type * as Loader from './load';

/**
 * Effects and stickers drawn on demand (D-180).
 *
 * The editor reads a manifest at once and fetches the drawing by category
 * when a design needs it. These check the three things that makes safe: the
 * manifest says what the art files say; every id has a download that holds
 * it; and nothing draws a part before it has arrived — nor could, because
 * the art is never part of the editor's own script.
 */

const ROOT = resolve(__dirname, '../../..');
const REGENERATE = 'The art manifest is out of step with the art files: run `npm run art:manifest`.';

/** Everything but the functions, as the manifest keeps it. */
const infoOf = (def: object): Record<string, unknown> =>
  Object.fromEntries(Object.entries(def).filter(([, value]) => typeof value !== 'function'));

/** A fresh copy of the loader, with nothing fetched yet. */
async function freshLoader(): Promise<typeof Loader> {
  vi.resetModules();
  return import('./load');
}

describe('the manifest', () => {
  it('says exactly what the art files say, in the same order', () => {
    expect(FRAME_EFFECTS, REGENERATE).toEqual([...ATMOSPHERE, ...LIGHT, ...CAMERA, ...STYLIZE].map(infoOf));
    expect(ELEMENT_EFFECTS, REGENERATE).toEqual(ELEMENT_ART.map(infoOf));
    expect(STICKERS, REGENERATE).toEqual([...SOCIAL, ...REACTIONS, ...BADGES, ...POINTERS].map(infoOf));
  });

  it('holds no drawing code', () => {
    for (const info of [...FRAME_EFFECTS, ...ELEMENT_EFFECTS, ...STICKERS]) {
      for (const [key, value] of Object.entries(info)) expect(typeof value, `${info.id}.${key}`).not.toBe('function');
    }
  });
});

describe('every id has a download', () => {
  it('names a group for every effect and sticker, and that group brings its art', async () => {
    const art = await freshLoader();
    for (const { id } of FRAME_EFFECTS) {
      const group = art.frameArtGroup(id);
      expect(group, id).toBeDefined();
      if (group === undefined) continue;
      await art.loadArtGroup(group);
      expect(art.frameArt(id)?.id, id).toBe(id);
    }
    for (const { id } of ELEMENT_EFFECTS) {
      const group = art.elementArtGroup(id);
      expect(group, id).toBe('element');
      if (group === undefined) continue;
      await art.loadArtGroup(group);
      expect(art.elementArt(id)?.id, id).toBe(id);
    }
    for (const { id } of STICKERS) {
      const group = art.stickerArtGroup(id);
      expect(group, id).toBeDefined();
      if (group === undefined) continue;
      await art.loadArtGroup(group);
      expect(art.stickerArt(id)?.id, id).toBe(id);
    }
    expect(art.artMisses()).toBe(0);
  });

  it('brings nothing for an id this build does not know, and counts no miss for it', async () => {
    const art = await freshLoader();
    expect(art.frameArtGroup('from-a-newer-build')).toBeUndefined();
    expect(art.stickerArtGroup('from-a-newer-build')).toBeUndefined();
    expect(art.frameArt('from-a-newer-build')).toBeUndefined();
    expect(art.stickerArt('from-a-newer-build')).toBeUndefined();
    expect(art.artMisses()).toBe(0);
  });

  it('fetches each group once, however often it is asked for', async () => {
    const art = await freshLoader();
    const first = art.loadArtGroup('social');
    expect(art.loadArtGroup('social')).toBe(first);
    expect(art.artGroupLoaded('social')).toBe(false);
    await first;
    expect(art.artGroupLoaded('social')).toBe(true);
  });
});

// ── Load before drawing ────────────────────────────────────────────────────

const DESIGN: Size = { w: 1080, h: 1080 };
const palette: Palette = { bg: '#000000', surface: '#111111', ink: '#ffffff', inkMuted: '#aaaaaa', accent: '#ff0000' };

function overlay(id: string, content: OverlayContent, patch: Partial<Overlay> = {}): Overlay {
  return {
    id, track: 0, startMs: 0, endMs: 4_000, kind: content.kind, content,
    transform: { x: 0.5, y: 0.5 }, enterAnim: 'none', exitAnim: 'none', ...patch,
  };
}

/** A project that uses art from every place a document can: the timeline, a scene, an element in it, an overlay and a sticker. */
function everywhere(): Project {
  const base = createProject({ mode: 'motionAd' });
  const scene = base.scenes[0];
  if (scene === undefined) throw new Error('no scene');
  return {
    ...base,
    effects: [{ id: 'fx-t', effectId: 'shake', startMs: 0, endMs: 2_000, intensity: 1, params: {} }],
    scenes: [{
      ...scene,
      inputs: {
        ...scene.inputs,
        effects: [{ id: 'fx-s', effectId: 'snow', startMs: 0, endMs: 2_000, intensity: 1, params: {} }],
        elementEffects: { logo: [{ id: 'fx-e', effectId: 'pulse', phase: 'during', durationMs: 1_000, intensity: 1, params: {} }] },
      },
    }],
    overlays: [
      overlay('ovl-a', makeStickerContent('like')),
      overlay('ovl-b', makeStickerContent('arrow-curve'), { effects: [{ id: 'fx-o', effectId: 'fade-in', phase: 'enter', durationMs: 600, intensity: 1, params: {} }] }),
    ],
  };
}

/** Draws every part of the project the art reads, with a fresh loader and renderer. */
async function drawEverything(project: Project, load: boolean): Promise<{ misses: number; ready: boolean }> {
  const art = await freshLoader();
  const run = await import('@/core/effects/run');
  const { overlayLayer } = await import('@/core/render/overlays');
  const { drawLayer } = await import('@/core/render/drawLayer');
  const { TextMeasurer } = await import('@/core/text/measure');
  if (load) await art.loadArtFor(project);
  const ready = art.artReady(project);

  const log: Call[] = [];
  const ctx = recorder(log, DESIGN);
  const dc = { ctx, palette, media: { getBitmap: () => null, getVideoFrame: () => null }, measurer: new TextMeasurer(ctx, new Map()), depth: 0 };
  const frameFx = run.fxOf([...(project.effects ?? []), ...(project.scenes[0]?.inputs.effects ?? [])]);
  run.frameCamera(frameFx, 1_000, DESIGN, palette);
  run.drawFrameEffects(ctx, frameFx, 1_000, DESIGN, palette, DESIGN, 1);
  const elementFx = Object.values(project.scenes[0]?.inputs.elementEffects ?? {}).flat()
    .map((effect) => ({ effectId: effect.effectId, startMs: 0, endMs: effect.durationMs, intensity: 1, params: effect.params, seed: 1 }));
  run.activeElementFx(elementFx, 500, { w: 100, h: 100 }, palette);
  let n = 0;
  for (const o of project.overlays) {
    const layer = overlayLayer(o, { design: DESIGN, id: (prefix) => `${prefix}-${n++}` });
    if (layer) drawLayer(dc, layer, 300);
  }
  return { misses: art.artMisses(), ready };
}

describe('load before drawing', () => {
  it('finds every group a project draws with, wherever it is used', async () => {
    const art = await freshLoader();
    expect(art.artGroupsIn(everywhere())).toEqual(['atmosphere', 'camera', 'element', 'social', 'pointers']);
    expect(art.artGroupsIn(createProject())).toEqual([]);
  });

  it('never asks the renderer for a part that has not arrived, once the project’s art is loaded', async () => {
    const drawn = await drawEverything(everywhere(), true);
    expect(drawn.ready).toBe(true);
    expect(drawn.misses).toBe(0);
  });

  it('notices — rather than drawing wrongly in silence — when something draws without loading', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const drawn = await drawEverything(everywhere(), false);
    error.mockRestore();
    expect(drawn.ready).toBe(false);
    // The shake, the snow, the pulse, the fade and both stickers.
    expect(drawn.misses).toBeGreaterThanOrEqual(6);
  });
});

// ── Never in the editor's own script ───────────────────────────────────────

const ART_FILES = [
  'src/core/effects/frame/atmosphere.ts', 'src/core/effects/frame/light.ts', 'src/core/effects/frame/camera.ts',
  'src/core/effects/frame/stylize.ts', 'src/core/effects/element.ts',
  'src/core/stickers/social.ts', 'src/core/stickers/reactions.ts', 'src/core/stickers/badges.ts',
  'src/core/stickers/pointers.ts', 'src/core/stickers/kit.ts',
];

function resolveImport(from: string, spec: string): string | null {
  const bare = spec.split('?')[0] ?? spec;
  let base: string;
  if (bare.startsWith('@/')) base = resolve(ROOT, 'src', bare.slice(2));
  else if (bare.startsWith('.')) base = resolve(dirname(from), bare);
  else return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, resolve(base, 'index.ts'), resolve(base, 'index.tsx')]) {
    if (existsSync(candidate) && /\.tsx?$/.test(candidate)) return candidate;
  }
  return null;
}

/** Every file reached from these by static imports — what downloads with them. Dynamic imports are the boundary. */
function staticClosure(entries: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const queue = entries.map((entry) => resolve(ROOT, entry));
  const statement = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined || seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(statement)) {
      // `?worker` and `?url` imports are bundles or files of their own.
      if (match[1]?.includes('?')) continue;
      const next = match[1] === undefined ? null : resolveImport(file, match[1]);
      if (next !== null && !seen.has(next)) queue.push(next);
    }
  }
  return seen;
}

describe('the art downloads on its own', () => {
  it('is not in the editor, either layout, the pickers or the renderer', () => {
    const closure = staticClosure([
      'src/studio/boot.tsx', 'src/ui/mobile/PhoneLayout.tsx', 'src/ui/shell/WideLayout.tsx',
      'src/ui/effects/EffectPicker.tsx', 'src/ui/elements/ElementPicker.tsx', 'src/core/render/renderFrame.ts',
      'src/landing/boot.tsx',
    ]);
    // A check that the walk follows imports at all: the renderer reaches the catalogue.
    expect(closure.has(resolve(ROOT, 'src/core/stickers/catalog.ts'))).toBe(true);
    for (const file of ART_FILES) expect(closure.has(resolve(ROOT, file)), file).toBe(false);
  });

  it('is not in the export worker until the worker asks for it', () => {
    const closure = staticClosure(['src/export/worker/export.worker.ts']);
    expect(closure.has(resolve(ROOT, 'src/core/art/load.ts'))).toBe(true);
    for (const file of ART_FILES) expect(closure.has(resolve(ROOT, file)), file).toBe(false);
  });
});
