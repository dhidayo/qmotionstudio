import type { Aspect, Palette } from '@/core/types';
import { summaryFor } from '@/templates/manifest';
import { designSamples } from '@/templates/samplePhotos';
import { defaultDesignName } from './designName';
import {
  SCHEMA_VERSION,
  type LogoSettings,
  type LookRestyle,
  type LookSettings,
  type PhotoInput,
  type Project,
  type Scene,
  type SceneInputs,
  type TextStyle,
} from './types';

export const DEFAULT_PALETTE: Palette = {
  bg: '#101014',
  surface: '#1d1d26',
  ink: '#f4f4f6',
  inkMuted: '#a0a0ae',
  accent: '#7c6cf5',
};

export const DEFAULT_LOOK: LookSettings = {
  palette: DEFAULT_PALETTE,
  background: 'gradient',
  grain: 0,
  vignette: 0.15,
  speed: 1,
  cornerRadius: 24,
};

/**
 * A scene's look restyled (D-121). Speed, corner radius and grain are the
 * person's and stay; so does a background picture of their own, which the new
 * colour then dims (D-120).
 */
export function restyleLook(look: LookSettings, restyle: LookRestyle): LookSettings {
  return {
    ...look,
    palette: restyle.palette,
    background: look.background === 'picture' ? 'picture' : restyle.background,
    vignette: restyle.vignette,
  };
}

export const DEFAULT_LOGO: LogoSettings = {
  mediaId: null,
  sizePct: 12,
  placement: 'bottomRight',
  x: 0.88,
  y: 0.88,
  opacity: 1,
  lockup: false,
  lockupText: '',
};

export const DEFAULT_SCENE_MS = 10_000;

/** crypto.randomUUID needs a secure context; localhost qualifies, so does https. */
function id(prefix: string): string {
  const uuid = globalThis.crypto.randomUUID();
  return `${prefix}_${uuid.slice(0, 8)}`;
}

/** The same generator, for actions that mint scenes and overlays. */
export const newId = id;

export function emptySceneInputs(): SceneInputs {
  return {
    photos: [],
    texts: {},
    logo: DEFAULT_LOGO,
    look: DEFAULT_LOOK,
    styleOverrides: { texts: {} },
    slotTransforms: {},
  };
}

/**
 * The sample photos a design opens on (D-184): the first `count` of its own
 * list, from the set that fits its purpose (templates/samplePhotos.ts). Ids
 * only — the media store holds the pixels (§5). Every list holds at least
 * ten different photographs; a design with more spots than that repeats from
 * the start rather than leaving a frame empty.
 *
 * `avoid` goes to the back of the queue: a scene added after another opens on
 * pictures its neighbour is not already showing.
 */
export function starterPhotos(count: number, templateId: string = DEFAULT_TEMPLATE_ID, avoid: readonly string[] = []): PhotoInput[] {
  return sampleIds(templateId, count, avoid).map(photoSpot);
}

/** `count` of a design's samples, those in `avoid` last, repeating only past the end of the list. */
function sampleIds(templateId: string, count: number, avoid: readonly string[] = []): string[] {
  const all = designSamples(templateId);
  const ordered = [...all.filter((id) => !avoid.includes(id)), ...all.filter((id) => avoid.includes(id))];
  return Array.from({ length: Math.max(0, count) }, (_, i) => ordered[i % ordered.length] ?? '');
}

function photoSpot(mediaId: string): PhotoInput {
  return { mediaId, frame: '3:4', sizeMode: 'template', sizePct: 100, cropMode: 'template' };
}

/**
 * The spots of a scene whose design is not in the library: the render-core
 * fixture, the aspect test card, an id from a newer version.
 */
export const DEFAULT_PHOTO_COUNT = 4;

/**
 * How many spots a design opens with (D-185): its own `default`, from the
 * slot range the manifest carries for it, so every route — a link, a
 * thumbnail, Start here, the landing, a new scene — opens it on the number
 * of photos it draws, each a different sample. A blanket four gave a design
 * that draws six people two of them twice (the team, hiring), since a design
 * with fewer photos than places cycles through them.
 */
export function openingPhotoCount(templateId: string): number {
  const slots = summaryFor(templateId)?.photoSlots;
  if (slots === undefined) return DEFAULT_PHOTO_COUNT;
  return Math.max(slots.min, Math.min(slots.default ?? DEFAULT_PHOTO_COUNT, slots.max));
}

export function createScene(
  templateId: string,
  durationMs = DEFAULT_SCENE_MS,
  photoCount = openingPhotoCount(templateId),
): Scene {
  return {
    id: id('scn'),
    templateId,
    durationMs,
    transitionIn: null,
    inputs: { ...emptySceneInputs(), photos: starterPhotos(photoCount, templateId) },
  };
}

/**
 * A new scene that carries on from the work already in the project (D-098).
 *
 * "Ensure continuity in user work": a scene added to an ad used to arrive with
 * the sample photos and default look, so every new beat meant re-adding the
 * person's own pictures and logo by hand. Now it starts from theirs —
 *
 *   photos   dealt from the project's own pool, beginning after the ones the
 *            scene it follows already shows, so two neighbouring beats do not
 *            open on the same picture. Samples only when there are none.
 *   logo     the one the scene it follows carries.
 *   look     that scene's palette, background and finish, so the new beat
 *            matches without being restyled. Speed resets: it is a timing
 *            choice about one beat, not a style.
 *
 * Text starts fresh from the new template's own placeholders, because text
 * slots differ from template to template and a headline carried into the
 * wrong slot is worse than none.
 */
/**
 * A scene's spots from the person's photos (D-152): each photograph once, from
 * `start` in the pool, and samples in any spots left over — never repeats of
 * their photo, so a later "Add photo" has a sample to take the place of.
 * Samples only when the pool is empty. `samples` is the design's own list
 * (D-184).
 */
export function dealPhotos(
  pool: readonly string[],
  count: number,
  start = 0,
  samples: readonly string[] = designSamples(DEFAULT_TEMPLATE_ID),
): PhotoInput[] {
  const own = pool.length === 0 ? [] : Array.from({ length: Math.min(count, pool.length) }, (_, i) => pool[(start + i) % pool.length] ?? '');
  const spare = samples.filter((id) => !own.includes(id));
  const ids = [...own, ...Array.from({ length: count - own.length }, (_, i) => spare[i % Math.max(1, spare.length)] ?? samples[0] ?? '')];
  return ids.map(photoSpot);
}

export function createSceneFrom(
  templateId: string,
  options: {
    readonly durationMs: number;
    readonly photoCount: number;
    readonly from?: Scene | undefined;
    readonly photoIds?: readonly string[];
  },
): Scene {
  const pool = options.photoIds ?? [];
  const count = Math.max(0, options.photoCount);
  const already = new Set(options.from?.inputs.photos.map((p) => p.mediaId) ?? []);
  const fresh = pool.filter((id) => !already.has(id));
  const ordered = fresh.length > 0 ? [...fresh, ...pool.filter((id) => already.has(id))] : pool;

  // Samples from the new design's own set (D-184), the ones its neighbour shows last.
  const neighbour = options.from?.inputs.photos.map((p) => p.mediaId) ?? [];
  const photos: PhotoInput[] = ordered.length === 0
    ? starterPhotos(count, templateId, neighbour)
    : dealPhotos(ordered, count, 0, designSamples(templateId));

  const from = options.from;
  return {
    id: id('scn'),
    templateId,
    durationMs: options.durationMs,
    transitionIn: null,
    inputs: {
      ...emptySceneInputs(),
      photos,
      ...(from ? { logo: from.inputs.logo, look: { ...from.inputs.look, speed: 1 } } : {}),
    },
  };
}

/**
 * Two built-in scenes that are not templates: '__demo__' is the M1 render-core
 * fixture and '__placeholder__' is the M0 aspect test card. They are reachable
 * via ?scene= and exist so the renderer's own regressions stay visible
 * independently of whatever the template library happens to contain.
 */
export const DEFAULT_OVERLAY_TEXT_STYLE: TextStyle = {
  fontId: 'headline',
  weight: 700,
  align: 'center',
  sizePct: 100,
  color: '',
  wrap: true,
  shadow: true,
  outline: false,
  pill: false,
  wrapWidthPct: 100,
  letterSpacingPct: 0,
};

/** How long a freshly dropped overlay lasts before the user drags its edges. */
export const DEFAULT_OVERLAY_MS = 3_000;

export const DEMO_TEMPLATE_ID = '__demo__';
export const PLACEHOLDER_TEMPLATE_ID = '__placeholder__';

/** What a new project opens with. */
export const DEFAULT_TEMPLATE_ID = 'depth-parallax';

export function createProject(options?: {
  name?: string;
  aspect?: Aspect;
  mode?: Project['mode'];
  templateId?: string;
  /** The design's own number (openingPhotoCount) unless the caller asks for another. */
  photoCount?: number;
  /** The design's own look (D-121), from the caller that knows the design. */
  look?: LookSettings;
}): Project {
  const timestamp = Date.now();
  const scene = createScene(options?.templateId ?? DEFAULT_TEMPLATE_ID, DEFAULT_SCENE_MS, options?.photoCount);
  const look = options?.look;
  const mode = options?.mode ?? 'showcase';
  const aspect = options?.aspect ?? '9:16';
  return {
    schemaVersion: SCHEMA_VERSION,
    id: id('prj'),
    // "Story, 19 Dec" (D-219): what it is and when it was started.
    name: options?.name ?? defaultDesignName(mode, aspect, timestamp),
    mode,
    aspect,
    scenes: [look === undefined ? scene : { ...scene, inputs: { ...scene.inputs, look } }],
    overlays: [],
    audio: [],
    brand: {
      logo: null,
      palette: DEFAULT_PALETTE,
      fontHeadline: 'headline',
      fontBody: 'body',
    },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}
