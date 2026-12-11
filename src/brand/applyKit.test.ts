import { describe, expect, it } from 'vitest';
import { safeBox, projectDesign } from '@/core/render/bounds';
import { layoutText, type TextMeasureContext } from '@/core/text/layout';
import type { Aspect, Layer } from '@/core/types';
import { createProject, DEFAULT_LOGO } from '@/document/defaults';
import type { PhotoInput, Scene, SceneInputs } from '@/document/types';
import { commit, emptyHistory, undo } from '@/state/undo';
import { fontString } from '@/fonts/registry';
import { createBuildContext } from '@/templates/buildContext';
import { loadAllTemplates } from '@/templates/registry';
import { isSceneTemplate, type SceneTemplate } from '@/templates/schema';
import { applyBrandKit, applyKitToProject, brandScene, kitFontFor, withKit } from './applyKit';
import { emptyKit, kitPalette, type BrandKit } from './kit';

/**
 * D-196: a kit changes only colours, fonts and the logo a design places, and
 * never breaks a design — across the whole library, in its widest face.
 */

const kit: BrandKit = {
  ...emptyKit('Acme', 1),
  id: 'kit_test',
  colours: ['#0b3d2e', '#f4efe6', '#e8b04b'],
  fontHeadline: 'sys:verdana',
  fontBody: 'sys:georgia',
  logo: { ...DEFAULT_LOGO, mediaId: 'upload:logo', placement: 'topLeft', sizePct: 14 },
  handle: '@acme',
};

/**
 * Words measured as wide as the face they are in: Verdana, the widest face a
 * kit can choose, a fifth wider than the app's own. A fit that only holds in
 * the narrow faces is found here.
 */
const WIDTH: Record<string, number> = { Verdana: 1.2, Georgia: 1.1 };
function measuring(): TextMeasureContext {
  const ctx = {
    font: '',
    letterSpacing: '',
    textBaseline: 'alphabetic' as const,
    measureText(text: string) {
      const size = Number(/(\d+(?:\.\d+)?)px/.exec(ctx.font)?.[1] ?? 10);
      const family = Object.keys(WIDTH).find((name) => ctx.font.includes(name));
      return { width: text.length * size * 0.55 * (family ? WIDTH[family] ?? 1 : 1) };
    },
  };
  return ctx;
}

function photo(index: number): PhotoInput {
  return { mediaId: `m${index}`, frame: '3:4', sizeMode: 'template', sizePct: 100, cropMode: 'template' };
}

function sceneFor(template: SceneTemplate): Scene {
  const base = createProject({ templateId: template.id, aspect: '1:1', photoCount: template.photoSlots.default }).scenes[0];
  if (!base) throw new Error('no scene');
  return { ...base, inputs: { ...base.inputs, photos: Array.from({ length: template.photoSlots.default }, (_, i) => photo(i)) } };
}

function build(template: SceneTemplate, inputs: SceneInputs, aspect: Aspect): Layer[] {
  const design = projectDesign(aspect);
  const ctx = createBuildContext({
    design,
    safe: safeBox(design),
    palette: inputs.look.palette,
    durationMs: template.defaultDurationMs,
    measureContext: measuring(),
  });
  return template.build(inputs, ctx);
}

function* flatten(layers: readonly Layer[]): Generator<Layer> {
  for (const layer of layers) {
    yield layer;
    if ('children' in layer) yield* flatten(layer.children);
  }
}

/** Each text layer's laid-out width, and whether it fits its wrap width and the frame. */
function textFits(layers: readonly Layer[], frameWidth: number): Map<string, boolean> {
  const fits = new Map<string, boolean>();
  for (const layer of flatten(layers)) {
    if (layer.type !== 'text') continue;
    const p = layer.props;
    const run = layoutText(measuring(), {
      text: p.text,
      font: fontString(p.fontId, p.fontSizePx, p.weight),
      fontSizePx: p.fontSizePx,
      letterSpacingPx: (p.letterSpacingPct / 100) * p.fontSizePx,
      lineHeight: p.lineHeight,
      align: p.align,
      maxWidthPx: p.maxWidthPx,
    });
    const limit = p.maxWidthPx ?? frameWidth;
    // A single word longer than the wrap width cannot be helped by wrapping; it is the template's case, not the font's.
    const longestWord = Math.max(0, ...p.text.split(/\s+/).map((word) => word.length));
    fits.set(layer.id, run.width <= limit + 0.5 || longestWord * p.fontSizePx * 0.55 * 1.2 > limit);
  }
  return fits;
}

const templates = (await loadAllTemplates()).filter(isSceneTemplate);

describe('kitFontFor', () => {
  it('maps the headline face to the heading font, the body face to the body font, and leaves the rest', () => {
    expect(kitFontFor('headline', kit)).toBe('sys:verdana');
    expect(kitFontFor('body', kit)).toBe('sys:georgia');
    expect(kitFontFor('mono', kit)).toBeNull();
  });
});

describe('brandScene', () => {
  const template = templates.find((t) => t.textSlots.length > 1 && t.supportsLogo);
  if (!template) throw new Error('no design with texts and a logo');

  it('changes the palette, the text slots’ fonts and the logo, and nothing else', () => {
    const scene = sceneFor(template);
    const branded = brandScene(scene, kit, template);
    expect(branded.inputs.look).toEqual({ ...scene.inputs.look, palette: kitPalette(kit) });
    expect(branded.inputs.photos).toBe(scene.inputs.photos);
    expect(branded.inputs.texts).toBe(scene.inputs.texts);
    expect(branded.inputs.slotTransforms).toBe(scene.inputs.slotTransforms);
    expect(branded.inputs.logo).toEqual({ ...kit.logo, lockup: true, lockupText: '@acme' });
    for (const slot of template.textSlots) {
      const own = branded.inputs.styleOverrides.texts[slot.id];
      const expected = kitFontFor(slot.defaultStyle.fontId ?? 'body', kit);
      if (expected !== null) expect(own).toEqual({ fontId: expected });
    }
  });

  it('keeps a text’s own size, weight and colour, changing only its font', () => {
    const slot = template.textSlots[0];
    if (!slot) throw new Error('no slot');
    const scene = sceneFor(template);
    const styled = { ...scene, inputs: { ...scene.inputs, styleOverrides: { texts: { [slot.id]: { sizePct: 80, weight: 600 as const, color: '#ff0000' } } } } };
    const own = brandScene(styled, kit, template).inputs.styleOverrides.texts[slot.id];
    expect(own).toMatchObject({ sizePct: 80, weight: 600, color: '#ff0000' });
  });

  it('puts no logo on a design that places none, and no fonts where the design is not known', () => {
    const noLogo = templates.find((t) => !t.supportsLogo);
    if (noLogo) expect(brandScene(sceneFor(noLogo), kit, noLogo).inputs.logo).toEqual(sceneFor(noLogo).inputs.logo);
    const scene = sceneFor(template);
    const unknown = brandScene(scene, kit, null);
    expect(unknown.inputs.styleOverrides).toBe(scene.inputs.styleOverrides);
    expect(unknown.inputs.logo).toBe(scene.inputs.logo);
    expect(unknown.inputs.look.palette).toEqual(kitPalette(kit));
  });

  it('leaves the logo off the lockup when the kit has no handle', () => {
    const plain = brandScene(sceneFor(template), { ...kit, handle: '  ' }, template);
    expect(plain.inputs.logo).toEqual(kit.logo);
  });

  it('adds nothing to a slot already in the kit’s font', () => {
    const own = emptyKit('Own fonts');
    const scene = sceneFor(template);
    expect(brandScene(scene, own, template).inputs.styleOverrides.texts).toEqual(scene.inputs.styleOverrides.texts);
  });
});

describe('applying to a project', () => {
  it('reaches every scene of a video, records the brand, and is one undo step', () => {
    const [first, second] = templates;
    if (!first || !second) throw new Error('too few designs');
    const project = { ...createProject({ templateId: first.id, aspect: '9:16', mode: 'motionAd' }) };
    const video = { ...project, scenes: [sceneFor(first), sceneFor(second)] };
    const map = new Map([[first.id, first], [second.id, second]]);
    const action = applyBrandKit(kit, map);
    const after = action.apply(video, { sceneIndex: 0 });
    expect(after.scenes.every((scene) => scene.inputs.look.palette.bg === '#0b3d2e')).toBe(true);
    expect(after.brand).toEqual({ logo: { mediaId: 'upload:logo' }, palette: kitPalette(kit), fontHeadline: 'sys:verdana', fontBody: 'sys:georgia' });

    const step = commit(emptyHistory, video, after, { label: action.label });
    const back = undo(step.history, step.project);
    expect(back.project).toBe(video);
  });

  it('on a design picked with "start with the kit", brands only the scene that changed', () => {
    const [first, second] = templates;
    if (!first || !second) throw new Error('too few designs');
    const video = { ...createProject({ templateId: first.id }), scenes: [sceneFor(first), sceneFor(second)] };
    const pick = { label: 'Change template', apply: (p: typeof video) => p };
    const after = withKit(pick, kit, new Map([[second.id, second]]), false).apply(video, { sceneIndex: 1 });
    expect(after.scenes[0]).toBe(video.scenes[0]);
    expect(after.scenes[1]?.inputs.look.palette.bg).toBe('#0b3d2e');
  });

  it('brands only the scenes asked for', () => {
    const [first] = templates;
    if (!first) throw new Error('no design');
    const video = { ...createProject({ templateId: first.id }), scenes: [sceneFor(first), sceneFor(first)] };
    const after = applyKitToProject(video, kit, () => first, [1]);
    expect(after.scenes[0]).toBe(video.scenes[0]);
  });
});

/*
 * Every design in the library, at every frame shape it claims, keeps its
 * layout and its fit in the kit's widest faces: the same parts, and every
 * text that fitted its width before still fits it after.
 */
describe.each(templates.map((t) => [t.id, t] as const))('%s in a brand kit', (_id, template) => {
  it('keeps its layers and its text fitting', () => {
    const scene = sceneFor(template);
    const branded = brandScene(scene, kit, template);
    for (const aspect of template.supportedAspects) {
      const before = build(template, scene.inputs, aspect);
      const after = build(template, branded.inputs, aspect);
      // The same parts: a marquee repeats its words as often as they fit across, so copies may differ in number, not in kind.
      const parts = (layers: readonly Layer[]): string[] => [...new Set([...flatten(layers)].map((l) => `${l.type}:${l.id.replace(/-\d+$/, '')}`))];
      expect(parts(after)).toEqual(parts(before));
      const width = projectDesign(aspect).w;
      const fitBefore = textFits(before, width);
      for (const [id, fits] of textFits(after, width)) {
        if (fitBefore.get(id) === true) expect.soft(fits, `${id} at ${aspect} no longer fits in the kit’s font`).toBe(true);
      }
    }
  });
});
