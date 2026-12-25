import { soundMediaId } from '@/audio/library';
import { kitPalette, type BrandKit } from '@/brand/kit';
import type { Palette } from '@/core/types';
import * as actions from '@/document/actions';
import { SYSTEM_FONTS } from '@/fonts/registry';
import type { LogoSettings, Project, Scene, TextStyle, Transition } from '@/document/types';
import { lookPreset, withLookPreset, LOOK_PRESETS } from '@/templates/_shared/look';
import type { SceneTemplate, Template } from '@/templates/schema';
import type { WorkspaceId } from '@/templates/workspaces';
import { MAX_CHANGE_SCENES } from './api';
import { AI_MUSIC, type DesignFact, type TemplateFact } from './catalogue';
import { AI_TEMPLATE_FACTS } from './catalogue.generated';
import { MAX_VIDEO_SCENES, validatePlan, type PlanContext, type ValidPlan, type ValidScene } from './plan';
import { buildProject } from './planToProject';
import type { BrandSummary } from './prompt';
import { PLAN_TRANSITIONS, type DesignPlan, type PlanTransition } from './schema';

/**
 * "Change it by asking" (D-238): the open design described as a plan, the
 * model's changed plan checked as any plan is (validatePlan), and the
 * difference made into ONE undoable edit of the design.
 *
 * Only what changed between the two plans is touched. A scene kept by the
 * change keeps everything else of its own — its photos, their crops, nudged
 * elements, effects, its logo's place — and only its words, length, photo
 * count or transition change if the plan says so. Layers added on top
 * (words, stickers, photos), recorded sounds and any sound but the library's
 * background music are never touched, since the plan does not describe them.
 *
 * Both plans are checked the same way before they are compared, so anything
 * the checker would trim in the design as it is now (a word past a slot's
 * length) trims the same in both and is not mistaken for a change.
 */

/** What the AI is told of a brand kit (D-230): its colours, fonts, handle and whether it has a logo, never the logo. */
export function brandSummary(kit: BrandKit | null): BrandSummary | null {
  if (kit === null) return null;
  return {
    colours: kit.colours.slice(0, 6),
    fontHeadline: kit.fontHeadline,
    fontBody: kit.fontBody,
    handle: kit.handle,
    hasLogo: kit.logo !== null && kit.logo.mediaId !== null,
  };
}

/** The undo step's name: "Undo AI change". */
export const CHANGE_UNDO_LABEL = 'AI change';

export type Described =
  | { readonly ok: true; readonly plan: DesignPlan; readonly colours: Palette }
  | { readonly ok: false; readonly reason: string };

type Facts = ReadonlyMap<string, TemplateFact>;

const factsById = (facts: readonly TemplateFact[]): Facts => new Map(facts.map((fact) => [fact.id, fact]));

const NOT_DESCRIBED = 'This design uses a layout the AI does not know, so it cannot be changed by asking. You can still change anything by hand.';

/** The ids of the designs a project uses, which its templates must be loaded for. */
export function designIds(project: Project): string[] {
  return [...new Set(project.scenes.map((scene) => scene.templateId))];
}

function sceneTemplate(templates: ReadonlyMap<string, Template>, id: string): SceneTemplate | null {
  const template = templates.get(id);
  return template?.kind === 'scene' ? template : null;
}

/** The words a slot shows now: the person's, or the design's own when they never typed any. */
function wordsIn(scene: Scene, slot: SceneTemplate['textSlots'][number]): string {
  const typed = scene.inputs.texts[slot.id];
  if (typed !== undefined) return typed;
  return slot.derive?.(scene.inputs.texts) ?? slot.placeholder;
}

const samePalette = (a: Palette, b: Palette): boolean =>
  a.bg === b.bg && a.surface === b.surface && a.ink === b.ink && a.inkMuted === b.inkMuted && a.accent === b.accent;

/** A look's id when the first scene wears one exactly, 'brand' for the kit's colours, else 'design' (as it is now). */
function lookNow(project: Project, kit: BrandKit | null): string {
  const palette = project.scenes[0]?.inputs.look.palette;
  if (palette === undefined) return 'design';
  if (kit !== null && samePalette(palette, kitPalette(kit))) return 'brand';
  return LOOK_PRESETS.find((look) => samePalette(look.palette, palette))?.id ?? 'design';
}

/** The slots drawn in the headline or the body face, which a plan's fonts change. */
function slotsInFace(template: SceneTemplate, face: 'headline' | 'body'): string[] {
  return template.textSlots.filter((slot) => (slot.defaultStyle.fontId ?? 'body') === face).map((slot) => slot.id);
}

/** The face every such slot is set to, when they all agree on one of their own; 'design' otherwise. */
function faceNow(project: Project, templates: ReadonlyMap<string, Template>, face: 'headline' | 'body'): string {
  const seen = new Set<string>();
  for (const scene of project.scenes) {
    const template = sceneTemplate(templates, scene.templateId);
    if (template === null) continue;
    for (const slot of slotsInFace(template, face)) seen.add(scene.inputs.styleOverrides.texts[slot]?.fontId ?? face);
  }
  const [only] = [...seen];
  return seen.size === 1 && only !== undefined && only !== face ? only : 'design';
}

function musicNow(project: Project): string {
  const ids = new Set(project.audio.map((clip) => clip.mediaId));
  return AI_MUSIC.find((sound) => ids.has(soundMediaId(sound)))?.id ?? '';
}

/** A caption and its hashtags apart again: a last paragraph of #tags only is the hashtags. */
export function splitCaption(caption: string): { readonly caption: string; readonly hashtags: string[] } {
  const parts = caption.trim().split(/\n\s*\n/);
  const last = parts.at(-1) ?? '';
  const tags = last.trim().split(/\s+/);
  if (parts.length > 0 && last.trim() !== '' && tags.every((tag) => /^#[\p{L}\p{N}_]+$/u.test(tag))) {
    return { caption: parts.slice(0, -1).join('\n\n').trim(), hashtags: tags.map((tag) => tag.slice(1)) };
  }
  return { caption: caption.trim(), hashtags: [] };
}

const kindOf = (transition: Transition | null): PlanTransition =>
  transition === null ? 'cut' : (PLAN_TRANSITIONS as readonly string[]).includes(transition.kind) ? transition.kind : 'crossFade';

/**
 * The open design as a plan (D-238), or why it cannot be one. Needs the
 * templates of its scenes loaded, for the words each slot shows when the
 * person never typed any.
 */
export function describeDesign(
  project: Project,
  templates: ReadonlyMap<string, Template>,
  kit: BrandKit | null,
  facts: readonly TemplateFact[] = AI_TEMPLATE_FACTS,
): Described {
  const byId = factsById(facts);
  if (project.scenes.length > MAX_CHANGE_SCENES) {
    return { ok: false, reason: `This video has more than ${String(MAX_CHANGE_SCENES)} scenes, which is more than can be changed by asking. You can still change anything by hand.` };
  }
  const first = project.scenes[0];
  if (first === undefined) return { ok: false, reason: NOT_DESCRIBED };
  const scenes = [];
  for (const [index, scene] of project.scenes.entries()) {
    const fact = byId.get(scene.templateId);
    const template = sceneTemplate(templates, scene.templateId);
    if (fact?.kind !== 'scene' || template === null) return { ok: false, reason: NOT_DESCRIBED };
    const texts = template.textSlots.flatMap((slot) => {
      const words = wordsIn(scene, slot);
      if (slot.list === undefined) return [{ slot: slot.id, text: words }];
      return words.split(slot.listSeparator ?? ',').map((entry) => entry.trim()).filter((entry) => entry !== '').map((text) => ({ slot: slot.id, text }));
    });
    scenes.push({
      templateId: scene.templateId,
      durationMs: scene.durationMs,
      transition: index === 0 ? 'cut' as const : kindOf(scene.transitionIn),
      photos: scene.inputs.photos.some((photo) => !actions.isSampleSpot(photo.mediaId)) ? 'mine' as const : 'samples' as const,
      photoCount: scene.inputs.photos.length,
      texts,
    });
  }
  const mode = project.mode === 'showcase' ? 'image' : 'video';
  const film = project.sourceAdTemplateId === undefined ? undefined : byId.get(project.sourceAdTemplateId);
  const { caption, hashtags } = splitCaption(project.caption ?? '');
  return {
    ok: true,
    plan: {
      name: project.name,
      mode,
      aspect: project.aspect,
      purpose: (mode === 'video' ? film?.purpose : undefined) ?? byId.get(first.templateId)?.purpose ?? '',
      filmId: '',
      lookId: lookNow(project, kit),
      fontHeadline: faceNow(project, templates, 'headline'),
      fontBody: faceNow(project, templates, 'body'),
      useLogo: project.scenes.some((scene) => scene.inputs.logo.mediaId !== null),
      musicId: mode === 'video' ? musicNow(project) : '',
      scenes,
      caption,
      hashtags,
    },
    colours: first.inputs.look.palette,
  };
}

/** How a change's plans are checked: as a new design's, but keeping the designs and scenes the design already has. */
export function changeContext(
  project: Project,
  options: { readonly tier: 'free' | 'pro'; readonly kit: BrandKit | null; readonly ownPhotos: number; readonly workspace: WorkspaceId; readonly facts?: readonly TemplateFact[] },
): PlanContext {
  const kit = options.kit;
  return {
    tier: options.tier,
    mode: project.mode === 'showcase' ? 'image' : 'video',
    aspect: project.aspect,
    ownPhotos: options.ownPhotos,
    kit: kit === null ? null : { palette: kitPalette(kit), hasLogo: kit.logo !== null && kit.logo.mediaId !== null },
    workspace: options.workspace,
    keep: new Set(designIds(project)),
    maxScenes: Math.max(MAX_VIDEO_SCENES, project.scenes.length),
    ...(options.facts === undefined ? {} : { facts: options.facts }),
  };
}

/**
 * Which scene of the design each scene of the changed plan is (D-238), by
 * index into the design's scenes, or null for a new one. Scenes with the same
 * design and the same words pair first, then the same design in order, so
 * removing the first of two alike keeps the second's own photos.
 */
export function matchScenes(before: readonly ValidScene[], after: readonly ValidScene[]): (number | null)[] {
  const used = new Set<number>();
  const sameWords = (a: ValidScene, b: ValidScene): boolean => JSON.stringify(a.texts) === JSON.stringify(b.texts);
  const match: (number | null)[] = after.map((scene) => {
    const i = before.findIndex((old, index) => !used.has(index) && old.templateId === scene.templateId && sameWords(old, scene));
    if (i >= 0) used.add(i);
    return i >= 0 ? i : null;
  });
  return match.map((found, j) => {
    if (found !== null) return found;
    const scene = after[j];
    const i = before.findIndex((old, index) => !used.has(index) && old.templateId === scene?.templateId);
    if (i < 0) return null;
    used.add(i);
    return i;
  });
}

/** The person's own logo, with the handle beside it, as a new design gets it (planToProject). */
function kitLogo(kit: BrandKit | null): LogoSettings | null {
  if (kit === null || kit.logo === null || kit.logo.mediaId === null) return null;
  const handle = kit.handle.trim();
  return handle.length > 0 ? { ...kit.logo, lockup: true, lockupText: handle } : kit.logo;
}

/**
 * The scenes a changed plan adds, built as a new design builds them
 * (planToProject): the person's photos dealt in, the plan's words, and the
 * design's colours as they are now unless the change gives new ones.
 */
export function newScenes(
  project: Project,
  before: ValidPlan,
  after: ValidPlan,
  match: readonly (number | null)[],
  templates: ReadonlyMap<string, Template>,
  options: { readonly kit: BrandKit | null; readonly photoIds: readonly string[] },
): Map<number, Scene> {
  const out = new Map<number, Scene>();
  const palette = project.scenes[0]?.inputs.look.palette;
  for (const [j, scene] of after.scenes.entries()) {
    if (match[j] !== null) continue;
    const plan: ValidPlan = {
      ...after,
      filmId: '',
      musicId: '',
      caption: '',
      fontHeadline: after.fontHeadline === 'design' ? before.fontHeadline : after.fontHeadline,
      fontBody: after.fontBody === 'design' ? before.fontBody : after.fontBody,
      scenes: [{ ...scene, transitionIn: null }],
    };
    const built = buildProject(plan, templates, { kit: options.kit, photoIds: options.photoIds }).scenes[0];
    if (built === undefined) continue;
    const keepColours = after.lookId === 'design' || after.lookId === before.lookId;
    out.set(j, keepColours && palette !== undefined ? { ...built, inputs: { ...built.inputs, look: { ...built.inputs.look, palette } } } : built);
  }
  return out;
}

type Step = { readonly action: actions.Action; readonly sceneIndex: number };

const one = (action: actions.Action, sceneIndex = 0): Step => ({ action, sceneIndex });

const seconds = (ms: number): string => {
  const s = Math.round(ms / 100) / 10;
  return `${String(s)} ${s === 1 ? 'second' : 'seconds'}`;
};

function lookName(id: string): string {
  if (id === 'brand') return 'your brand colours';
  return lookPreset(id)?.label ?? id;
}

function faceName(id: string): string {
  return SYSTEM_FONTS.find((font) => font.id === id)?.label ?? (id === 'headline' ? 'the design’s headline face' : id === 'body' ? 'the design’s body face' : id);
}

/** The checker's notes that matter to a person, in their words, once each. */
export function plainNotes(fixes: readonly string[]): string[] {
  const notes = new Set<string>();
  for (const fix of fixes) {
    if (fix.includes('shortened')) notes.add('Some words were shortened to fit their space.');
    else if (fix.startsWith('video cut to')) notes.add('The video was kept within your plan’s length.');
    else if (fix.startsWith('brand text does not read')) notes.add('Your brand colours were not used: the words would be hard to read on them.');
    else if (fix.startsWith('no brand kit')) notes.add('You have no brand kit yet, so brand colours could not be used.');
    else if (fix.startsWith('design "')) notes.add('A layout the AI chose is not available here, so a similar one was used.');
    else if (fix.startsWith('kept the first')) notes.add('Some scenes were left out to stay within the limit.');
  }
  return [...notes];
}

export type PlannedChange = {
  /** One undo step, or null when nothing changes. */
  readonly action: actions.Action | null;
  /** What changed, in plain words, for the list after the change. */
  readonly changes: readonly string[];
  /** The checker's notes, in plain words. */
  readonly notes: readonly string[];
};

/**
 * The difference between the design's plan and the changed one, as one
 * action (D-238). `built` holds the new scenes (`newScenes`), by their index
 * in the changed plan.
 */
export function planChange(
  project: Project,
  before: ValidPlan,
  after: ValidPlan,
  built: ReadonlyMap<number, Scene>,
  templates: ReadonlyMap<string, Template>,
  options: { readonly kit: BrandKit | null; readonly facts?: readonly TemplateFact[] },
): PlannedChange {
  const byId = factsById(options.facts ?? AI_TEMPLATE_FACTS);
  const design = (id: string): DesignFact | undefined => {
    const fact = byId.get(id);
    return fact?.kind === 'scene' ? fact : undefined;
  };
  const steps: Step[] = [];
  const changes: string[] = [];
  const video = project.mode !== 'showcase';
  const match = matchScenes(before.scenes, after.scenes);
  const where = (t: number): string => (video ? `Scene ${String(t + 1)}: ` : '');

  // The scenes: new ones added at the end, those left out removed, then all put in the plan's order with its transitions.
  const added: Scene[] = [];
  for (const [j] of after.scenes.entries()) {
    const scene = built.get(j);
    if (match[j] === null && scene !== undefined) {
      added.push(scene);
      steps.push(one(actions.addScene(scene)));
    }
  }
  const kept = new Set(match.filter((i): i is number => i !== null));
  const removed = project.scenes.map((_, i) => i).filter((i) => !kept.has(i));
  for (const i of [...removed].reverse()) steps.push(one(actions.removeScene(i)));
  const order = after.scenes.map((_, j) => {
    const i = match[j];
    return i === null || i === undefined ? built.get(j)?.id ?? null : project.scenes[i]?.id ?? null;
  }).filter((id): id is string => id !== null);
  steps.push(one({
    label: 'Order scenes',
    apply: (p) => {
      const byScene = new Map(p.scenes.map((scene) => [scene.id, scene]));
      const scenes = order.map((id) => byScene.get(id)).filter((scene): scene is Scene => scene !== undefined);
      if (scenes.length !== p.scenes.length) return p;
      const next = scenes.map((scene, t): Scene => {
        const j = t;
        const i = match[j];
        const wanted = after.scenes[j]?.transitionIn ?? null;
        let transitionIn: Transition | null;
        if (t === 0) transitionIn = null;
        else if (i !== null && i !== undefined && kindOf(before.scenes[i]?.transitionIn ?? null) === kindOf(wanted)) transitionIn = scene.transitionIn ?? wanted;
        else transitionIn = wanted;
        return transitionIn === scene.transitionIn ? scene : { ...scene, transitionIn };
      });
      const same = next.every((scene, t) => scene === p.scenes[t]);
      return same ? p : { ...p, scenes: next, updatedAt: Date.now() };
    },
  }));

  for (const scene of added) {
    const t = order.indexOf(scene.id);
    changes.push(video ? `Added scene ${String(t + 1)}: ${design(scene.templateId)?.name ?? 'a new design'}` : `New layout: ${design(scene.templateId)?.name ?? 'a new design'}`);
  }
  if (video) {
    for (const i of removed) changes.push(`Removed “${design(project.scenes[i]?.templateId ?? '')?.name ?? 'a scene'}” (was scene ${String(i + 1)})`);
    const keptOrder = match.filter((i): i is number => i !== null);
    if (keptOrder.some((i, k) => k > 0 && i < (keptOrder[k - 1] ?? -1))) changes.push('Scenes put in a new order');
  }
  let transitions = 0;
  for (const [j, i] of match.entries()) {
    if (j > 0 && i !== null && kindOf(before.scenes[i]?.transitionIn ?? null) !== kindOf(after.scenes[j]?.transitionIn ?? null)) transitions += 1;
  }
  if (transitions > 0) changes.push(transitions === 1 ? 'A new transition between scenes' : `New transitions between ${String(transitions)} scenes`);

  // Each kept scene's words, length and photo count, at its place after the reorder.
  let retimed = 0;
  for (const [t, i] of match.entries()) {
    if (i === null) continue;
    const was = before.scenes[i];
    const now = after.scenes[t];
    const fact = design(now?.templateId ?? '');
    const template = sceneTemplate(templates, now?.templateId ?? '');
    if (was === undefined || now === undefined || fact === undefined) continue;
    const reworded: string[] = [];
    for (const [slot, text] of Object.entries(now.texts)) {
      if (was.texts[slot] === text) continue;
      steps.push(one(actions.setText(slot, text), t));
      reworded.push(template?.textSlots.find((s) => s.id === slot)?.label ?? slot);
    }
    if (reworded.length > 0) changes.push(`${where(t)}${reworded.join(', ')} reworded`);
    if (now.durationMs !== was.durationMs && video) {
      steps.push(one(actions.setSceneDurationAt(t, now.durationMs, { min: fact.minMs, max: fact.maxMs }), t));
      retimed += 1;
    }
    if (now.photoCount !== was.photoCount) {
      steps.push(one(actions.setPhotoCount(now.photoCount, { min: fact.photos.min, max: fact.photos.max }), t));
      changes.push(`${where(t)}${String(now.photoCount)} photo ${now.photoCount === 1 ? 'spot' : 'spots'} (was ${String(was.photoCount)})`);
    }
  }
  if (video) {
    const total = (plan: ValidPlan): number => plan.scenes.reduce((sum, scene) => sum + scene.durationMs, 0);
    if (total(after) !== total(before)) changes.push(`Length: about ${seconds(total(after))} (was about ${seconds(total(before))})`);
    else if (retimed > 0) changes.push(retimed === 1 ? 'One scene’s length changed' : `${String(retimed)} scenes’ lengths changed`);
  }

  // Colours, faces and logo across every scene, the new ones included.
  const kit = options.kit;
  if (after.lookId !== before.lookId && after.lookId !== 'design') {
    const preset = lookPreset(after.lookId);
    const palette = after.lookId === 'brand' && kit !== null ? kitPalette(kit) : null;
    if (preset !== undefined || palette !== null) {
      steps.push(one({
        label: 'Change look',
        apply: (p) => ({
          ...p,
          scenes: p.scenes.map((scene) => ({
            ...scene,
            inputs: { ...scene.inputs, look: preset !== undefined ? withLookPreset(scene.inputs.look, preset) : { ...scene.inputs.look, palette: palette ?? scene.inputs.look.palette } },
          })),
          updatedAt: Date.now(),
        }),
      }));
      changes.push(`Colours: ${lookName(after.lookId)}`);
    }
  }
  for (const face of ['headline', 'body'] as const) {
    const wanted = face === 'headline' ? after.fontHeadline : after.fontBody;
    const had = face === 'headline' ? before.fontHeadline : before.fontBody;
    if (wanted === had || wanted === 'design') continue;
    steps.push(one({
      label: 'Change font',
      apply: (p) => ({
        ...p,
        scenes: p.scenes.map((scene) => {
          const template = sceneTemplate(templates, scene.templateId);
          if (template === null) return scene;
          const texts: Record<string, Partial<TextStyle>> = { ...scene.inputs.styleOverrides.texts };
          for (const slot of slotsInFace(template, face)) texts[slot] = { ...texts[slot], fontId: wanted };
          return { ...scene, inputs: { ...scene.inputs, styleOverrides: { ...scene.inputs.styleOverrides, texts } } };
        }),
        updatedAt: Date.now(),
      }),
    }));
    changes.push(`${face === 'headline' ? 'Headline' : 'Body'} font: ${faceName(wanted)}`);
  }
  if (after.useLogo !== before.useLogo) {
    const logo = kitLogo(kit);
    if (!after.useLogo) {
      steps.push(one({
        label: 'Remove logo',
        apply: (p) => ({ ...p, scenes: p.scenes.map((scene) => ({ ...scene, inputs: { ...scene.inputs, logo: { ...scene.inputs.logo, mediaId: null } } })), updatedAt: Date.now() }),
      }));
      changes.push('Logo removed');
    } else if (logo !== null) {
      steps.push(one({
        label: 'Add logo',
        apply: (p) => ({
          ...p,
          scenes: p.scenes.map((scene) => (design(scene.templateId)?.logo === true ? { ...scene, inputs: { ...scene.inputs, logo } } : scene)),
          updatedAt: Date.now(),
        }),
      }));
      changes.push('Your logo added');
    }
  }

  // The library's background music; any other sound, a recorded voice among them, stays.
  if (video && after.musicId !== before.musicId) {
    const old = AI_MUSIC.find((sound) => sound.id === before.musicId);
    const oldIds = old === undefined ? [] : project.audio.filter((clip) => clip.mediaId === soundMediaId(old)).map((clip) => clip.id);
    const sound = AI_MUSIC.find((s) => s.id === after.musicId);
    if (sound?.loop) {
      const clip = actions.makeAudioClip(soundMediaId(sound), {
        durationMs: sound.durationMs,
        loop: sound.loop,
        lengthMs: Math.max(1, after.scenes.reduce((sum, scene) => sum + scene.durationMs, 0)),
        fitsVideo: true,
        gainDb: sound.defaultGainDb,
        fadeInMs: 100,
        fadeOutMs: 1_200,
      });
      steps.push(one(oldIds.length > 0 ? actions.replaceAudio(oldIds, clip) : actions.addAudio(clip)));
      changes.push(`Music: ${sound.name}`);
    } else if (after.musicId === '' && oldIds.length > 0) {
      for (const id of oldIds) steps.push(one(actions.removeAudio(id)));
      changes.push('Music removed');
    }
  }

  if (after.caption !== before.caption) {
    steps.push(one(actions.setCaption(after.caption)));
    changes.push('Caption rewritten');
  }
  if (after.name !== before.name) {
    steps.push(one(actions.renameProject(after.name)));
    changes.push(`Name: “${after.name}”`);
  }

  const before_ = new Set(before.fixes);
  const notes = plainNotes(after.fixes.filter((fix) => !before_.has(fix)));
  const meaningful = changes.length > 0;
  return {
    action: meaningful
      ? { label: CHANGE_UNDO_LABEL, apply: (p) => steps.reduce((acc, step) => step.action.apply(acc, { sceneIndex: step.sceneIndex }), p) }
      : null,
    changes,
    notes,
  };
}

/** Both plans checked the same way, ready to compare. */
export function checkBoth(described: DesignPlan, changed: DesignPlan, ctx: PlanContext): { readonly before: ValidPlan; readonly after: ValidPlan } {
  return { before: validatePlan(described, ctx), after: validatePlan(changed, ctx) };
}
