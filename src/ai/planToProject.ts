import { soundMediaId } from '@/audio/library';
import { kitBrand, kitPalette, type BrandKit } from '@/brand/kit';
import * as actions from '@/document/actions';
import { DEFAULT_LOGO, DEFAULT_LOOK, createProject, dealPhotos, newId, emptySceneInputs, starterPhotos } from '@/document/defaults';
import { migrate } from '@/document/migrate';
import { totalDurationMs } from '@/document/select/timeline';
import type { FontId, LookSettings, PhotoInput, Project, Scene, TextStyle } from '@/document/types';
import { designLook } from '@/templates/looks';
import { loadTemplate } from '@/templates/registry';
import { beatSamples, designSamples } from '@/templates/samplePhotos';
import { lookPreset, withLookPreset } from '@/templates/_shared/look';
import type { AdTemplate, SceneTemplate, Template } from '@/templates/schema';
import { AI_MUSIC } from './catalogue';
import type { ValidPlan } from './plan';

/**
 * A validated plan made into a normal project (D-230): the same scenes,
 * looks, photos, words and logo a person would get by picking the templates
 * by hand, so every part of it is editable as usual. Nothing is saved here;
 * the picker writes the one the person picks.
 *
 * In two parts: `loadPlanTemplates` fetches the designs' code, and
 * `buildProject` is pure apart from fresh ids and the clock, so it is tested
 * in Node from hand-written plans. The result always passes `migrate()`.
 */

export type BuildOptions = {
  /** The person's brand kit, or null. */
  readonly kit: BrandKit | null;
  /** Their own photos, by media id, dealt where the plan says "mine". */
  readonly photoIds: readonly string[];
};

/** Every template the plan needs — its film and each scene's design — loaded. */
export async function loadPlanTemplates(
  plan: ValidPlan,
  load: (id: string) => Promise<Template> = loadTemplate,
): Promise<Map<string, Template>> {
  const ids = [...new Set([...(plan.filmId === '' ? [] : [plan.filmId]), ...plan.scenes.map((scene) => scene.templateId)])];
  const loaded = await Promise.all(ids.map(async (id) => [id, await load(id)] as const));
  return new Map(loaded);
}

function sceneTemplate(templates: ReadonlyMap<string, Template>, id: string): SceneTemplate {
  const template = templates.get(id);
  if (template?.kind !== 'scene') throw new Error(`buildProject: the design "${id}" is not loaded.`);
  return template;
}

/** The scene's look before any brand colours: a preset, the film's own, or the design's own. */
function baseLook(plan: ValidPlan, templateId: string, film: AdTemplate | null): LookSettings {
  const preset = lookPreset(plan.lookId);
  if (preset !== undefined) return withLookPreset(DEFAULT_LOOK, preset);
  const filmPreset = film?.paletteId === undefined ? undefined : lookPreset(film.paletteId);
  if (filmPreset !== undefined) return withLookPreset(DEFAULT_LOOK, filmPreset);
  return designLook(templateId);
}

/** The faces a plan or the brand gives the template's headline and body slots. */
function fontOverrides(
  template: SceneTemplate,
  faces: { readonly headline: FontId | null; readonly body: FontId | null },
): Record<string, Partial<TextStyle>> {
  const out: Record<string, Partial<TextStyle>> = {};
  for (const slot of template.textSlots) {
    const base = slot.defaultStyle.fontId ?? 'body';
    const face = base === 'headline' ? faces.headline : base === 'body' ? faces.body : null;
    if (face !== null && face !== base) out[slot.id] = { fontId: face };
  }
  return out;
}

export function buildProject(plan: ValidPlan, templates: ReadonlyMap<string, Template>, options: BuildOptions): Project {
  const film = plan.filmId === '' ? null : templates.get(plan.filmId);
  if (film !== null && film?.kind !== 'ad') throw new Error(`buildProject: the film "${plan.filmId}" is not loaded.`);
  const kit = options.kit;
  const brand = plan.lookId === 'brand' && kit !== null;
  const faces = {
    headline: plan.fontHeadline !== 'design' ? plan.fontHeadline : brand ? kit.fontHeadline : null,
    body: plan.fontBody !== 'design' ? plan.fontBody : brand ? kit.fontBody : null,
  };
  const kitLogo = plan.useLogo && kit?.logo?.mediaId ? kit.logo : null;
  const handle = kit?.handle.trim() ?? '';

  // One cursor across the person's photos, so neighbouring scenes open on different pictures (D-098).
  let cursor = 0;
  let previous: readonly string[] = [];
  const scenes: Scene[] = plan.scenes.map((step, index) => {
    const template = sceneTemplate(templates, step.templateId);
    const beat = film?.scenes[index];
    let photos: PhotoInput[];
    if (step.photos === 'mine' && options.photoIds.length > 0) {
      const samples = film ? beatSamples(film.id, step.templateId) : designSamples(step.templateId);
      photos = dealPhotos(options.photoIds, step.photoCount, cursor, samples);
      const used = Math.min(step.photoCount, options.photoIds.length);
      cursor += used === options.photoIds.length ? 1 : used;
    } else {
      photos = starterPhotos(step.photoCount, step.templateId, previous);
    }
    previous = photos.map((photo) => photo.mediaId);
    const look = baseLook(plan, step.templateId, film ?? null);
    return {
      id: newId('scn'),
      templateId: step.templateId,
      durationMs: step.durationMs,
      // A film keeps its own transitions (D-004: never on the first scene).
      transitionIn: index === 0 ? null : film ? beat?.transitionIn ?? null : step.transitionIn,
      inputs: {
        ...emptySceneInputs(),
        photos,
        // A film's own words where the plan said nothing for a slot.
        texts: { ...(beat?.texts ?? {}), ...step.texts },
        look: brand ? { ...look, palette: kitPalette(kit) } : look,
        styleOverrides: { texts: fontOverrides(template, faces) },
        logo: kitLogo !== null && template.supportsLogo
          ? (handle.length > 0 ? { ...kitLogo, lockup: true, lockupText: handle } : kitLogo)
          : DEFAULT_LOGO,
      },
    };
  });

  const base = createProject({ name: plan.name, aspect: plan.aspect, mode: plan.mode === 'image' ? 'showcase' : 'motionAd' });
  const usesOwn = plan.scenes.some((scene) => scene.photos === 'mine') && options.photoIds.length > 0;
  let project: Project = {
    ...base,
    scenes,
    ...(kit === null ? {} : { brand: kitBrand(kit) }),
    ...(usesOwn ? { photoLibrary: [...options.photoIds] } : {}),
    ...(plan.caption === '' ? {} : { caption: plan.caption }),
    ...(film ? { sourceAdTemplateId: film.id } : {}),
  };

  // Background music under the whole video, looping, as the Sounds window puts it (D-156).
  const sound = plan.mode === 'video' ? AI_MUSIC.find((s) => s.id === plan.musicId) : undefined;
  if (sound?.loop) {
    const clip = actions.makeAudioClip(soundMediaId(sound), {
      durationMs: sound.durationMs,
      loop: sound.loop,
      lengthMs: Math.max(1, totalDurationMs(project)),
      fitsVideo: true,
      gainDb: sound.defaultGainDb,
      fadeInMs: 100,
      fadeOutMs: 1_200,
    });
    project = { ...project, audio: [clip] };
  }

  const checked = migrate(JSON.parse(JSON.stringify(project)) as unknown);
  if (!checked.ok) throw new Error(`buildProject: the plan made a project that does not open (${checked.reason}).`);
  return checked.project;
}

/** Loads what the plan needs and builds it. */
export async function planToProject(plan: ValidPlan, options: BuildOptions): Promise<Project> {
  return buildProject(plan, await loadPlanTemplates(plan), options);
}
