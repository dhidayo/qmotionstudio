import type { Palette, PaletteRole, PropValues } from '@/core/types';
import { DEFAULT_LOGO, newId, restyleLook } from '../defaults';
import { designSamples } from '@/templates/samplePhotos';
import { NO_SLOT_TRANSFORM } from '../types';
import { isAnimated, overlayMediaId, poseAt, poseIndexAt } from '../select/overlay';
import { nudgeAt, nudgePoses, parseSlotKey } from '@/core/render/slots';
import { MIN_MOTION_MS, movedSpan, newSpan, resizedSpan, spanOf } from '../select/motion';
import { MAX_TRACKS, compactTracks, overlapsOn, placeNew, settleTrack, usedTracks } from '../select/tracks';
import { sceneLengthMs, sceneSpans, totalDurationMs } from '../select/timeline';
import { filmSpeed } from '../select/pace';
import { MIN_AUDIO_CLIP_MS, fitClip } from '../select/audio';
import { MAX_LOOP_LENGTH_MS, clipDurationMs, isLooping, loopPhaseOf, loopWindowMs } from '@/core/audio/envelope';
import { projectPhotos } from '../select/media';
import { VIDEO_VOLUME_MAX_DB, VIDEO_VOLUME_MIN_DB } from '../select/videoSound';
import { layersInSpan, placeAmong } from '../select/sceneLayers';
import { MODE_LABEL } from '../modeNames';
import { copyName } from '../designName';
import { LOGO_KEY } from '../types';
import type { ElementColor, ShapeOverride } from '../types';
import { listEntries, withListItem } from '@/templates/_shared/numbering';
import type {
  AnimPreset,
  AudioClip,
  BackgroundTreatment,
  LookRestyle,
  EffectClip,
  EffectParams,
  ElementEffect,
  ElementPhase,
  LockupPosition,
  LogoPlacement,
  MotionTuning,
  Overlay,
  OverlayContent,
  OverlayEasing,
  OverlayPose,
  PhotoCropMode,
  PhotoFrame,
  PhotoInput,
  PhotoSizeMode,
  Project,
  ProjectMode,
  Scene,
  SceneInputs,
  SlotKey,
  SlotPose,
  SlotTransform,
  TextStyle,
  Transition,
  TransitionKind,
} from '../types';

/**
 * Document actions (§8).
 *
 * "All inspector edits go through the same undoable document action pipeline.
 * No inspector control may mutate the document directly."
 *
 * An action is a pure `Project -> Project` plus the metadata the history needs.
 * Keeping them out here rather than inside the store means they are testable in
 * Node, and means the store's only job is to apply one and record it.
 *
 * `coalesceKey` marks actions that fire continuously — slider drags, colour
 * pickers. Consecutive commits sharing a key collapse into one undo step, so
 * ⌘Z steps back over a whole drag rather than one pointer-move at a time.
 */

/**
 * Which scene an inspector edit lands on.
 *
 * Showcase has exactly one scene, so M0–M4 could hard-code index 0. A Motion Ad
 * has many, and the four inspector tabs edit whichever one is selected — but
 * *which* one is editor state, not document state, so it cannot live in the
 * action and it cannot live in the project. It arrives as a scope at dispatch
 * time instead, which is the one place that knows both (D-045).
 */
export type ActionScope = { readonly sceneIndex: number };

export const FIRST_SCENE: ActionScope = { sceneIndex: 0 };

export type Action = {
  readonly label: string;
  readonly coalesceKey?: string;
  apply(project: Project, scope: ActionScope): Project;
};

// ── Plumbing ────────────────────────────────────────────────────────────────

function editSceneAt(project: Project, index: number, edit: (scene: Scene) => Scene): Project {
  const scene = project.scenes[index];
  if (!scene) return project;

  const next = edit(scene);
  if (next === scene) return project;

  const scenes = [...project.scenes];
  scenes[index] = next;
  return { ...project, scenes, updatedAt: Date.now() };
}

function editScene(project: Project, scope: ActionScope, edit: (scene: Scene) => Scene): Project {
  return editSceneAt(project, scope.sceneIndex, edit);
}

function editInputs(
  project: Project,
  scope: ActionScope,
  edit: (inputs: SceneInputs, templateId: string) => SceneInputs,
): Project {
  return editScene(project, scope, (scene) => {
    const inputs = edit(scene.inputs, scene.templateId);
    return inputs === scene.inputs ? scene : { ...scene, inputs };
  });
}

function editPhotos(
  project: Project,
  scope: ActionScope,
  edit: (photos: readonly PhotoInput[], templateId: string) => readonly PhotoInput[],
): Project {
  return editInputs(project, scope, (inputs, templateId) => {
    const photos = edit(inputs.photos, templateId);
    return photos === inputs.photos ? inputs : { ...inputs, photos };
  });
}

function editPhotoAt(
  project: Project,
  scope: ActionScope,
  index: number,
  edit: (photo: PhotoInput) => PhotoInput,
): Project {
  return editPhotos(project, scope, (photos) => {
    const photo = photos[index];
    if (!photo) return photos;
    const next = edit(photo);
    if (next === photo) return photos;
    const copy = [...photos];
    copy[index] = next;
    return copy;
  });
}

function editOverlay(project: Project, id: string, edit: (overlay: Overlay) => Overlay): Project {
  const index = project.overlays.findIndex((o) => o.id === id);
  const current = project.overlays[index];
  if (!current) return project;

  const next = edit(current);
  if (next === current) return project;

  const overlays = [...project.overlays];
  overlays[index] = next;
  return { ...project, overlays, updatedAt: Date.now() };
}

const clamp = (value: number, low: number, high: number): number =>
  value < low ? low : value > high ? high : value;

// ── Photos (§8.1) ───────────────────────────────────────────────────────────

/*
 * A design's photo spots, each showing one of the person's photographs or a
 * sample (D-152).
 *
 * "When users add their photos, please remove a sample photo for each
 * uploaded photos. E.g. if a template has 4 photos and a user uploads 3
 * photos, remove the first three sample photos and replace with the three
 * uploaded photos. When user do plus to make design accommodate 6 photos, you
 * use sample photos for those until the number of picture uploaded match the
 * design." So nothing here repeats their photo just to fill a spot: a
 * photograph takes the place of one sample, and a spot with nothing of theirs
 * in it shows a sample — one this scene is not already showing.
 */

/** A spot showing one of the bundled samples (or the template's empty stand-in), free for a photo of the person's own. */
export function isSampleSpot(mediaId: string): boolean {
  return mediaId.startsWith('sample:') || mediaId.startsWith('__empty_');
}

/**
 * The next `count` samples a scene is not already showing, in the order of
 * its design's own list (D-184). Only once every one of them is on screen —
 * ten at the least — does one appear twice; a design can have twelve spots.
 */
function unusedSamples(shown: readonly string[], count: number, pool: readonly string[]): string[] {
  const taken = new Set(shown);
  const out = pool.filter((id) => !taken.has(id)).slice(0, count);
  for (let i = 0; out.length < count && pool.length > 0; i++) {
    out.push(pool[i % pool.length] ?? '');
  }
  return out;
}

/**
 * A scene's sample spots dealt again from a design's own list (D-184): what
 * picking a design does to the samples, so it opens on photographs that fit
 * it. Photographs of the person's own stay where they are, the spots keep
 * their frames and sizes, and the template's empty stand-ins are left alone.
 */
export function redealSamples(photos: readonly PhotoInput[], pool: readonly string[]): readonly PhotoInput[] {
  const dealt = (spot: PhotoInput): boolean => spot.mediaId.startsWith('sample:');
  const count = photos.filter(dealt).length;
  if (count === 0) return photos;
  const samples = unusedSamples(photos.filter((spot) => !dealt(spot)).map((p) => p.mediaId), count, pool);
  let next = 0;
  const out = photos.map((spot) => (dealt(spot) ? withPicture(spot, samples[next++] ?? spot.mediaId) : spot));
  return out.every((spot, i) => spot === photos[i]) ? photos : out;
}

/** The same spot showing another picture: its frame and size stay; a crop belonged to the old picture and goes. */
function withPicture(spot: PhotoInput, mediaId: string): PhotoInput {
  if (spot.mediaId === mediaId) return spot;
  const { cropRect: _crop, ...rest } = spot;
  return { ...rest, mediaId };
}

/** A new spot, framed like the one the template would otherwise have repeated there. */
function newSpot(photos: readonly PhotoInput[], at: number, mediaId: string): PhotoInput {
  const like = photos.length === 0 ? undefined : photos[at % photos.length];
  return { mediaId, frame: like?.frame ?? '3:4', sizeMode: 'template', sizePct: 100, cropMode: 'template' };
}

/**
 * Fewer spots (D-152): samples go first, from the end, so a photograph of the
 * person's own is dropped only when there are no samples left to drop.
 */
function shrunk(photos: readonly PhotoInput[], count: number): readonly PhotoInput[] {
  const kept = keptSpots(photos, count);
  return kept.length === photos.length ? photos : kept.map((i) => photos[i]).filter((p): p is PhotoInput => p !== undefined);
}

/** Which spots `shrunk` keeps, by their place before, in order. */
function keptSpots(photos: readonly PhotoInput[], count: number): readonly number[] {
  const all = photos.map((_, i) => i);
  if (count >= photos.length) return all;
  let surplus = photos.length - count;
  const drop = new Set<number>();
  for (let i = photos.length - 1; i >= 0 && surplus > 0; i--) {
    if (isSampleSpot(photos[i]?.mediaId ?? '')) { drop.add(i); surplus -= 1; }
  }
  return all.filter((i) => !drop.has(i)).slice(0, count);
}

/**
 * Where each photo spot's changes go when spots are taken out (D-170): a
 * nudge, an effect or motion on a photo stays with that photo as the spots
 * after it move up, and the changes on a spot taken out go with it. `kept`
 * is the spots that stay, by their place before, in their new order.
 */
function spotMoves(before: number, kept: readonly number[]): ReadonlyMap<SlotKey, SlotKey | null> {
  const moves = new Map<SlotKey, SlotKey | null>();
  const stays = new Set(kept);
  for (let i = 0; i < before; i++) if (!stays.has(i)) moves.set(`photo:${i}`, null);
  kept.forEach((from, to) => { if (from !== to) moves.set(`photo:${from}`, `photo:${to}`); });
  return moves;
}

/** Fewer spots, their changes kept on their photos (D-170). */
function withSpots(inputs: SceneInputs, kept: readonly number[]): SceneInputs {
  const photos = kept.map((i) => inputs.photos[i]).filter((p): p is PhotoInput => p !== undefined);
  if (photos.length === inputs.photos.length) return inputs;
  return withKeysMoved({ ...inputs, photos }, spotMoves(inputs.photos.length, kept));
}

/** Spots added at the end, up to `count`, each showing a sample the scene is not already showing. */
function grownWithSamples(photos: readonly PhotoInput[], count: number, pool: readonly string[]): readonly PhotoInput[] {
  if (count <= photos.length) return photos;
  const samples = unusedSamples(photos.map((p) => p.mediaId), count - photos.length, pool);
  return [...photos, ...samples.map((id, i) => newSpot(photos, photos.length + i, id))];
}

/** The chosen spots back to samples, each a sample the scene is not already showing. Spots already showing one are left as they are. */
function backToSamples(
  photos: readonly PhotoInput[],
  which: (spot: PhotoInput, index: number) => boolean,
  pool: readonly string[],
): readonly PhotoInput[] {
  const turning = (spot: PhotoInput, index: number): boolean => !isSampleSpot(spot.mediaId) && which(spot, index);
  const count = photos.filter(turning).length;
  if (count === 0) return photos;
  const staying = photos.filter((spot, i) => !turning(spot, i)).map((p) => p.mediaId);
  const samples = unusedSamples(staying, count, pool);
  let next = 0;
  return photos.map((spot, i) => (turning(spot, i) ? withPicture(spot, samples[next++] ?? '') : spot));
}

/** Where newly added photographs went (D-152). */
export type PhotoPlacement = {
  readonly photos: readonly PhotoInput[];
  /** Samples that gave way to a photograph of the person's own. */
  readonly replaced: number;
  /** Spots added for the rest, within the design's limit. */
  readonly added: number;
  /** Photographs with no spot left for them: they wait in Your photos. */
  readonly waiting: readonly string[];
};

/**
 * Photographs into a scene's spots: the sample spots first, in order, then
 * new spots up to `maxPhotos` — the design's limit, 0 for a design with no
 * photo spots. A spot already showing a photograph of the person's own is
 * never taken; one already in the scene is not placed twice.
 */
export function placeInSpots(
  photos: readonly PhotoInput[],
  mediaIds: readonly string[],
  maxPhotos: number,
): PhotoPlacement {
  const shown = new Set(photos.map((p) => p.mediaId));
  const fresh = [...new Set(mediaIds)].filter((id) => !shown.has(id) && !isSampleSpot(id));
  const out = [...photos];
  let next = 0;
  let replaced = 0;
  for (let i = 0; i < out.length && next < fresh.length; i++) {
    const spot = out[i];
    const id = fresh[next];
    if (spot === undefined || id === undefined || !isSampleSpot(spot.mediaId)) continue;
    out[i] = withPicture(spot, id);
    next += 1;
    replaced += 1;
  }
  let added = 0;
  for (let id = fresh[next]; id !== undefined && out.length < maxPhotos; id = fresh[next]) {
    out.push(newSpot(photos, out.length, id));
    next += 1;
    added += 1;
  }
  return { photos: replaced + added === 0 ? photos : out, replaced, added, waiting: fresh.slice(next) };
}

export function removePhoto(index: number): Action {
  return {
    label: 'Remove photo',
    // The photos after it move up one spot, and their nudges and effects with them (D-170).
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) =>
        index < 0 || index >= inputs.photos.length ? inputs : withSpots(inputs, inputs.photos.map((_, i) => i).filter((i) => i !== index)),
      ),
  };
}

/**
 * Puts a different photograph in one slot, from the canvas (D-107).
 *
 * A template with more slots than photos reuses the photos it has (§8.1), so
 * slot 4 of a two-photo scene is showing photo 2 again. Replacing it there has
 * to change slot 4 only — so the list grows, the same way the template already
 * reuses, until the slot has an entry of its own. The rest of the photo's
 * settings (frame, size) stay; its crop belonged to the old picture and goes.
 */
export function replacePhoto(index: number, mediaId: string): Action {
  return {
    label: 'Replace photo',
    apply: (project, scope) =>
      editPhotos(project, scope, (photos) => {
        if (index < 0) return photos;
        const grown = [...photos];
        while (grown.length <= index) {
          const source = photos[grown.length % Math.max(1, photos.length)];
          grown.push(source ?? { mediaId, frame: '3:4', sizeMode: 'template', sizePct: 100, cropMode: 'template' });
        }
        const current = grown[index];
        if (!current) return photos;
        if (current.mediaId === mediaId && grown.length === photos.length) return photos;
        const { cropRect: _crop, ...rest } = current;
        grown[index] = { ...rest, mediaId };
        return grown;
      }),
  };
}

/**
 * Photographs into a design's photo spots, in order (D-116, D-137, D-152).
 *
 * By default only the scene being worked on: "when I clicked on a scene and
 * add your photos, the photos is applied to all scenes. I expected … only the
 * current scene so that I can design the next screen separately." With
 * `everyScene` — Photos → Use on every scene — every scene in turn, starting
 * with this one and carrying on through the list rather than restarting, so
 * neighbouring scenes do not open on the same picture.
 *
 * A scene shows each photograph once: with more spots than photographs, the
 * rest show samples rather than repeats (D-152). The scene worked on takes
 * any photographs left over as new spots, up to `maxPhotos` — its design's
 * limit. One undo step, however many scenes it touches.
 */
export function placeOwnPhotos(
  mediaIds: readonly string[],
  options: { readonly everyScene?: boolean; readonly maxPhotos?: number } = {},
): Action {
  return {
    label: options.everyScene === true ? 'Use photos on every scene' : mediaIds.length === 1 ? 'Use your photo' : `Use ${mediaIds.length} photos`,
    apply: (project, scope) => {
      const ids = [...new Set(mediaIds)].filter((id) => !isSampleSpot(id));
      if (ids.length === 0 || project.scenes[scope.sceneIndex] === undefined) return project;
      const count = project.scenes.length;
      const order = options.everyScene === true
        ? Array.from({ length: count }, (_, i) => (scope.sceneIndex + i) % count)
        : [scope.sceneIndex];
      const scenes = [...project.scenes];
      let cursor = 0;
      let changed = false;
      for (const index of order) {
        const scene = scenes[index];
        if (scene === undefined) continue;
        const photos = scene.inputs.photos;
        const here = index === scope.sceneIndex;
        const spots = here ? Math.max(photos.length, Math.min(options.maxPhotos ?? photos.length, ids.length)) : photos.length;
        const take = Math.min(spots, ids.length);
        const chosen: PhotoInput[] = [];
        for (let i = 0; i < take; i++) {
          const id = ids[(cursor + i) % ids.length] ?? '';
          const spot = photos[i];
          chosen.push(spot === undefined ? newSpot(photos, i, id) : withPicture(spot, id));
        }
        // All of them shown here: the next scene opens on the next one, not the same first picture.
        cursor += take === ids.length ? 1 : take;
        const next = backToSamples([...chosen, ...photos.slice(take)], (_, i) => i >= take, designSamples(scene.templateId));
        if (next.length === photos.length && next.every((spot, i) => spot === photos[i])) continue;
        scenes[index] = { ...scene, inputs: { ...scene.inputs, photos: next } };
        changed = true;
      }
      return changed ? keepInLibrary(project, { ...project, scenes, updatedAt: Date.now() }) : project;
    },
  };
}

// ── Your photos (D-147) ─────────────────────────────────────────────────────
//
// "When I click add, you simply add to list of photos that can be used in the
// project." A phone's camera hands over one picture at a time; replacing the
// scene's photos with each one lost the picture before. Every photograph
// added stays in the project's list until the person deletes it, and adding
// only ever takes the place of samples (D-152) — never of a photo of theirs.

function withLibrary(project: Project, mediaIds: readonly string[]): Project {
  const current = project.photoLibrary ?? projectPhotos(project);
  const added = mediaIds.filter((id) => !current.includes(id) && !id.startsWith('sample:'));
  if (added.length === 0 && project.photoLibrary !== undefined) return project;
  return { ...project, photoLibrary: [...current, ...added], updatedAt: Date.now() };
}

/** Photographs into "Your photos" alone, placed nowhere yet. */
export function addToLibrary(mediaIds: readonly string[]): Action {
  return { label: 'Add to Your photos', apply: (project) => withLibrary(project, mediaIds) };
}

/** Wraps an action so the photographs it uses also join "Your photos", in the same undo step. */
export function alsoInLibrary(action: Action, mediaIds: readonly string[]): Action {
  return { ...action, apply: (project, scope) => withLibrary(action.apply(project, scope), mediaIds) };
}

/**
 * Photographs already in Your photos into the scene being worked on (D-152):
 * each takes the place of a sample, first spot first, or a new spot while the
 * design has room. Nothing of the person's own is replaced; with no room left
 * it changes nothing, and the panel says the design is full.
 */
export function placePhotos(mediaIds: readonly string[], options: { readonly maxPhotos: number }): Action {
  return {
    label: mediaIds.length === 1 ? 'Use your photo' : `Use ${mediaIds.length} photos`,
    apply: (project, scope) =>
      editPhotos(project, scope, (photos) => placeInSpots(photos, mediaIds, options.maxPhotos).photos),
  };
}

/**
 * "Add your photos" (D-147, D-152) — from either button, the camera, a drop
 * or a paste: new photographs join "Your photos", and each takes the place of
 * one sample in the scene being worked on, first spot first. More than the
 * scene has samples add spots up to its design's limit; any beyond that wait
 * in Your photos. So camera shots taken one at a time fill the spots in turn,
 * and none replaces another.
 */
export function addYourPhotos(mediaIds: readonly string[], options: { readonly maxPhotos: number }): Action {
  return {
    label: mediaIds.length === 1 ? 'Add your photo' : `Add ${mediaIds.length} photos`,
    apply: (project, scope) => {
      if (mediaIds.length === 0) return project;
      return withLibrary(placePhotos(mediaIds, options).apply(project, scope), mediaIds);
    },
  };
}

/**
 * Photographs on top of the design, anywhere (D-124), kept in Your photos too
 * (D-147) — in one undo step however many there are. What a design with no
 * photo spots does with the photos added to it (D-152).
 */
export function addPhotoLayers(overlays: readonly Overlay[]): Action {
  return {
    label: overlays.length === 1 ? 'Add photo on top' : `Add ${overlays.length} photos on top`,
    apply: (project) => {
      if (overlays.length === 0) return project;
      const ids = overlays.flatMap((o) => (o.content.kind === 'photo' ? [o.content.mediaId] : []));
      return withLibrary({ ...project, overlays: [...project.overlays, ...overlays], updatedAt: Date.now() }, ids);
    },
  };
}

/**
 * The × on a spot (D-152): the spot shows a sample again — one the scene is
 * not already showing. The photograph stays in Your photos.
 */
export function sampleAt(index: number): Action {
  return {
    label: 'Use a sample again',
    apply: (project, scope) => keepInLibrary(project, editPhotos(project, scope, (photos, templateId) => backToSamples(photos, (_, i) => i === index, designSamples(templateId)))),
  };
}

/**
 * A project saved before Your photos existed reads its list from its scenes
 * (D-147); taking a photograph out of a spot must not take it out of the list
 * too. Writes the list down first whenever an edit drops a photo from view.
 */
function keepInLibrary(before: Project, after: Project): Project {
  if (after === before || after.photoLibrary !== undefined) return after;
  return { ...after, photoLibrary: [...new Set([...projectPhotos(before), ...projectPhotos(after)])] };
}

/** Every spot in the scene back to samples (D-152). The photographs stay in Your photos. */
export function restoreSamples(): Action {
  return {
    label: 'Use samples again',
    apply: (project, scope) => keepInLibrary(project, editPhotos(project, scope, (photos, templateId) => backToSamples(photos, () => true, designSamples(templateId)))),
  };
}

/**
 * Takes a photograph out of the project (D-147): out of "Your photos", off
 * every spot that showed it — each shows a sample instead (D-152) — and off
 * the canvas where it was added on top, or behind as the background.
 */
export function removeFromLibrary(mediaId: string): Action {
  return {
    label: 'Delete photo',
    apply: (project) => {
      const scenes = project.scenes.map((scene): Scene => {
        const { photos, look } = scene.inputs;
        let inputs = scene.inputs;
        const freed = backToSamples(photos, (spot) => spot.mediaId === mediaId, designSamples(scene.templateId));
        if (freed !== photos) inputs = { ...inputs, photos: freed };
        if (look.backgroundMediaId === mediaId) {
          const { backgroundMediaId: _gone, ...keep } = look;
          inputs = { ...inputs, look: { ...keep, background: look.background === 'picture' ? 'solid' : look.background } };
        }
        return inputs === scene.inputs ? scene : { ...scene, inputs };
      });
      const overlays = project.overlays.filter((o) => overlayMediaId(o.content) !== mediaId);
      return {
        ...project,
        scenes,
        overlays: overlays.length === project.overlays.length ? project.overlays : overlays,
        photoLibrary: projectPhotos(project).filter((id) => id !== mediaId),
        updatedAt: Date.now(),
      };
    },
  };
}

export function reorderPhoto(from: number, to: number): Action {
  return {
    label: 'Reorder photos',
    apply: (project, scope) =>
      editPhotos(project, scope, (photos) => {
        if (from === to || from < 0 || from >= photos.length || to < 0 || to >= photos.length) {
          return photos;
        }
        const copy = [...photos];
        const [moved] = copy.splice(from, 1);
        if (!moved) return photos;
        copy.splice(to, 0, moved);
        return copy;
      }),
  };
}

/**
 * The "Photo spots" stepper: how many spots the design fills, which is a
 * document edit rather than a view setting — two projects with the same
 * photos but different counts render differently.
 *
 * A new spot shows the next sample the scene is not already showing, never a
 * repeat of the person's photo (D-152): "when user do plus to make design
 * accommodate 6 photos, you use sample photos for those until the number of
 * picture uploaded match the design." Fewer spots drop the last ones.
 */
export function setPhotoCount(count: number, bounds: { min: number; max: number }): Action {
  return {
    label: 'Change photo count',
    coalesceKey: 'photoCount',
    apply: (project, scope) =>
      keepInLibrary(project, editInputs(project, scope, (inputs, templateId) => {
        const { photos } = inputs;
        const target = Math.round(clamp(count, bounds.min, bounds.max));
        if (target === photos.length) return inputs;
        // Samples go first, from wherever they are; the photos after one move up, their changes with them (D-170).
        if (target < photos.length) return withSpots(inputs, keptSpots(photos, target));
        return { ...inputs, photos: grownWithSamples(photos, target, designSamples(templateId)) };
      })),
  };
}

export function setPhotoFrame(index: number, frame: PhotoFrame): Action {
  return {
    label: 'Change frame ratio',
    apply: (project, scope) => editPhotoAt(project, scope, index, (photo) => ({ ...photo, frame })),
  };
}

export function setPhotoSizeMode(index: number, sizeMode: PhotoSizeMode): Action {
  return {
    label: 'Change size mode',
    apply: (project, scope) => editPhotoAt(project, scope, index, (photo) => ({ ...photo, sizeMode })),
  };
}

export function setPhotoSizePct(index: number, sizePct: number): Action {
  return {
    label: 'Change photo size',
    coalesceKey: `photoSize:${index}`,
    apply: (project, scope) =>
      editPhotoAt(project, scope, index, (photo) => ({ ...photo, sizePct: clamp(sizePct, 100, 400) })),
  };
}

export function setPhotoCropMode(index: number, cropMode: PhotoCropMode): Action {
  return {
    label: 'Change crop mode',
    apply: (project, scope) => editPhotoAt(project, scope, index, (photo) => ({ ...photo, cropMode })),
  };
}

// ── Text (§8.2) ─────────────────────────────────────────────────────────────

export function setText(slotId: string, text: string): Action {
  return {
    label: 'Edit text',
    // Typing is one undo step per field, not one per keystroke.
    coalesceKey: `text:${slotId}`,
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) =>
        inputs.texts[slotId] === text
          ? inputs
          : { ...inputs, texts: { ...inputs.texts, [slotId]: text } },
      ),
  };
}

/**
 * A removed text put back as the design wrote it (D-124): the slot's own text
 * returns, rather than an empty field to retype.
 */
export function restoreText(slotId: string): Action {
  return {
    label: 'Put text back',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        if (!(slotId in inputs.texts)) return inputs;
        const { [slotId]: _removed, ...texts } = inputs.texts;
        return { ...inputs, texts };
      }),
  };
}

export function setTextStyle(
  slotId: string,
  patch: Partial<TextStyle>,
  options?: { label?: string; coalesceKey?: string },
): Action {
  return {
    label: options?.label ?? 'Change text style',
    ...(options?.coalesceKey === undefined ? {} : { coalesceKey: options.coalesceKey }),
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({
        ...inputs,
        styleOverrides: {
          ...inputs.styleOverrides,
          texts: {
            ...inputs.styleOverrides.texts,
            [slotId]: { ...inputs.styleOverrides.texts[slotId], ...patch },
          },
        },
      })),
  };
}

// ── Logo (§8.3) ─────────────────────────────────────────────────────────────

export function setLogoMedia(mediaId: string | null): Action {
  return {
    label: mediaId === null ? 'Remove logo' : 'Add logo',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({ ...inputs, logo: { ...inputs.logo, mediaId } })),
  };
}

export function setLogoSize(sizePct: number): Action {
  return {
    label: 'Resize logo',
    coalesceKey: 'logoSize',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({
        ...inputs,
        logo: { ...inputs.logo, sizePct: clamp(sizePct, 2, 40) },
      })),
  };
}

export function setLogoPlacement(placement: LogoPlacement): Action {
  return {
    label: 'Move logo',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({ ...inputs, logo: { ...inputs.logo, placement } })),
  };
}

/**
 * §8.3's free placement, normalised against the safe box.
 *
 * Switches `placement` to 'free' as a side effect: dragging a logo that is
 * pinned to a corner obviously means "stop pinning it", and making the user
 * change a dropdown before the drag does anything is exactly the sort of modal
 * detail nobody should have to learn.
 */
export function setLogoPosition(x: number, y: number): Action {
  return {
    label: 'Move logo',
    coalesceKey: 'logoPlacementDrag',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({
        ...inputs,
        logo: { ...inputs.logo, placement: 'free', x: clamp(x, 0, 1), y: clamp(y, 0, 1) },
      })),
  };
}

/**
 * Size and position together, for a resize drag.
 *
 * One action rather than `setLogoSize` followed by `setLogoPosition`, because
 * `commit` only merges an entry with the one immediately before it: two
 * dispatches per pointermove carry two different coalesce keys, so neither
 * ever merges and a single drag pushes a hundred entries and evicts the real
 * history. That bug has already been paid for once, on the music track.
 */
export function setLogoBox(sizePct: number, x: number, y: number): Action {
  return {
    label: 'Resize logo',
    coalesceKey: 'logoPlacementDrag',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({
        ...inputs,
        logo: {
          ...inputs.logo,
          placement: 'free',
          sizePct: clamp(sizePct, 2, 40),
          x: clamp(x, 0, 1),
          y: clamp(y, 0, 1),
        },
      })),
  };
}

/**
 * Nudging one of the template's own elements (B).
 *
 * The values are offsets, so this composes: dragging twice adds up, and the
 * template still owns the layout underneath. One coalesce key per slot, so a
 * whole drag is one undo step and dragging a different slot starts a new one.
 */
export function nudgeSlot(key: SlotKey, patch: Partial<SlotTransform>): Action {
  return {
    label: 'Move element',
    coalesceKey: `slotTransform:${key}`,
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        const current = inputs.slotTransforms[key] ?? NO_SLOT_TRANSFORM;
        const next: SlotTransform = {
          offsetX: patch.offsetX ?? current.offsetX,
          offsetY: patch.offsetY ?? current.offsetY,
          scale: clamp(patch.scale ?? current.scale, 0.1, 8),
          rotation: patch.rotation ?? current.rotation,
          z: patch.z ?? current.z,
        };
        return { ...inputs, slotTransforms: { ...inputs.slotTransforms, [key]: next } };
      }),
  };
}

/**
 * Keyframes for one of the template's own elements (B, animated).
 *
 * The same shape as an overlay's: a whole pose per moment rather than a track
 * per property, seeded from whatever the nudge already is at that time so
 * keying a move does not reset a resize made earlier.
 */
export function setSlotPose(key: SlotKey, atMs: number, patch: Partial<SlotPose>): Action {
  return {
    label: 'Move element',
    coalesceKey: `slotPose:${key}:${Math.round(atMs / POSE_TOLERANCE_MS)}`,
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        const current = inputs.slotTransforms[key] ?? NO_SLOT_TRANSFORM;
        const at = Math.max(0, Math.round(atMs));
        const base = nudgeAt(current, at);
        const seeded: SlotPose = { ...base, ...patch, atMs: at };

        const poses = nudgePoses(current);
        const index = poses.findIndex((pose) => Math.abs(pose.atMs - at) <= POSE_TOLERANCE_MS);
        const next =
          index >= 0
            ? poses.map((pose, i) => (i === index ? { ...seeded, atMs: pose.atMs } : pose))
            : [...poses, seeded].sort((a, b) => a.atMs - b.atMs);

        return {
          ...inputs,
          slotTransforms: { ...inputs.slotTransforms, [key]: { ...current, poses: next } },
        };
      }),
  };
}

/** Turns a slot's keyframes on (seeded from where it is) or off (frozen there). */
export function setSlotAnimated(key: SlotKey, animated: boolean, atMs: number): Action {
  return {
    label: animated ? 'Animate element' : 'Stop animating element',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        const current = inputs.slotTransforms[key] ?? NO_SLOT_TRANSFORM;

        if (animated) {
          if ((current.poses?.length ?? 0) > 0) return inputs;
          const seed: SlotPose = { atMs: 0, ...strip(current) };
          return {
            ...inputs,
            slotTransforms: { ...inputs.slotTransforms, [key]: { ...current, poses: [seed] } },
          };
        }

        const frozen = nudgeAt(current, atMs);
        const { poses: _poses, ...rest } = current;
        return {
          ...inputs,
          slotTransforms: {
            ...inputs.slotTransforms,
            [key]: { ...rest, ...strip(frozen) },
          },
        };
      }),
  };
}

export function removeSlotPose(key: SlotKey, atMs: number): Action {
  return {
    label: 'Remove keyframe',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        const current = inputs.slotTransforms[key];
        if (!current?.poses) return inputs;

        const remaining = current.poses.filter(
          (pose) => Math.abs(pose.atMs - atMs) > POSE_TOLERANCE_MS,
        );
        if (remaining.length === current.poses.length) return inputs;

        // The last one going means the nudge stops moving, frozen where it was.
        if (remaining.length === 0) {
          const frozen = nudgeAt(current, atMs);
          const { poses: _poses, ...rest } = current;
          return {
            ...inputs,
            slotTransforms: { ...inputs.slotTransforms, [key]: { ...rest, ...strip(frozen) } },
          };
        }

        return {
          ...inputs,
          slotTransforms: { ...inputs.slotTransforms, [key]: { ...current, poses: remaining } },
        };
      }),
  };
}

/** A pose without its time, which is what the resting values are. */
function strip(pose: Omit<SlotPose, 'atMs'>): Omit<SlotPose, 'atMs'> {
  return {
    offsetX: pose.offsetX,
    offsetY: pose.offsetY,
    scale: pose.scale,
    rotation: pose.rotation,
  };
}

/**
 * Stacking, for one of the template's own elements.
 *
 * Expressed as a z *nudge* like the rest of D-061, so it survives a template
 * change and is undone by the same "Reset to template". Front and back rather
 * than forward and backward by one: a step needs to know what the neighbours
 * are, and the document holds nudges rather than the built layer list, so it
 * cannot see them. Front and back is also what the question usually is.
 */
export function arrangeSlot(key: SlotKey, to: 'front' | 'back'): Action {
  return {
    label: to === 'front' ? 'Bring to front' : 'Send to back',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        const all = Object.values(inputs.slotTransforms).map((t) => t.z);
        const z = to === 'front' ? Math.max(0, ...all) + 1 : Math.min(0, ...all) - 1;
        const current = inputs.slotTransforms[key] ?? NO_SLOT_TRANSFORM;
        if (current.z === z) return inputs;
        return {
          ...inputs,
          slotTransforms: { ...inputs.slotTransforms, [key]: { ...current, z } },
        };
      }),
  };
}

/**
 * Puts one element back where the template had it.
 *
 * This is what makes B safe to offer at all. Letting people move anything is
 * only reasonable if getting back to the designed layout is one click, and
 * because a nudge is stored as an offset, "reset" really is just forgetting
 * it — there is no original position to try to reconstruct.
 */
export function resetSlot(key: SlotKey): Action {
  return {
    label: 'Reset element',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        if (!(key in inputs.slotTransforms)) return inputs;
        const next = Object.fromEntries(
          Object.entries(inputs.slotTransforms).filter(([entry]) => entry !== key),
        );
        return { ...inputs, slotTransforms: next };
      }),
  };
}

/**
 * Style's "Reset layout and shapes": every element back where the design put
 * it, and every part of the design (D-159) back as it was made — its colour,
 * its outline, and back if it was deleted — in one undo step (D-170). Before,
 * it reset the moves only, so a recoloured or deleted part outlived "the
 * whole layout" being reset. Words, photos, the look and effects stay.
 */
export function resetSceneLayout(): Action {
  return {
    label: 'Reset layout and shapes',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        if (Object.keys(inputs.slotTransforms).length === 0 && inputs.shapeOverrides === undefined) return inputs;
        const { shapeOverrides: _parts, ...rest } = inputs;
        return { ...rest, slotTransforms: {} };
      }),
  };
}

// ── A design's own parts (D-159) ───────────────────────────────────────────

/**
 * One part's changes, with empty entries removed so that "untouched" stays
 * absent — the document of a project that never touched a part is exactly
 * what it was.
 */
function editShape(
  inputs: SceneInputs,
  key: SlotKey,
  edit: (current: ShapeOverride) => ShapeOverride,
): SceneInputs {
  const all = inputs.shapeOverrides ?? {};
  const current = all[key] ?? {};
  const next = edit(current);
  if (JSON.stringify(next) === JSON.stringify(current)) return inputs;
  const { [key]: _old, ...rest } = all;
  const kept = Object.keys(next).length === 0 ? rest : { ...rest, [key]: next };
  if (Object.keys(kept).length === 0) {
    const { shapeOverrides: _gone, ...without } = inputs;
    return without;
  }
  return { ...inputs, shapeOverrides: kept };
}

/** A part's own colour; null puts the design's back. One undo step per drag of the picker. */
export function setShapeColor(key: SlotKey, color: NonNullable<ElementColor> | null): Action {
  return {
    label: 'Change shape colour',
    coalesceKey: `shapeColor:${key}`,
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => editShape(inputs, key, ({ color: _c, ...rest }) => (color === null ? rest : { ...rest, color }))),
  };
}

/** The colour of a part's edge, where it has one of another colour. */
export function setShapeOutline(key: SlotKey, outline: NonNullable<ElementColor> | null): Action {
  return {
    label: 'Change outline colour',
    coalesceKey: `shapeOutline:${key}`,
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => editShape(inputs, key, ({ outline: _o, ...rest }) => (outline === null ? rest : { ...rest, outline }))),
  };
}

/** "Delete shape": the part leaves the design, and anything that sits on it with it. */
export function hideShape(key: SlotKey): Action {
  return {
    label: 'Delete shape',
    apply: (project, scope) => editInputs(project, scope, (inputs) => editShape(inputs, key, (current) => ({ ...current, hidden: true }))),
  };
}

/** "Put back": a deleted part returns as it was before it was deleted. */
export function showShape(key: SlotKey): Action {
  return {
    label: 'Put shape back',
    apply: (project, scope) => editInputs(project, scope, (inputs) => editShape(inputs, key, ({ hidden: _h, ...rest }) => rest)),
  };
}

/** A part exactly as the design made it: its colours, its place and its stacking. */
export function resetShape(key: SlotKey): Action {
  return {
    label: 'Reset shape',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        const cleared = editShape(inputs, key, () => ({}));
        if (!(key in cleared.slotTransforms)) return cleared;
        const { [key]: _t, ...slotTransforms } = cleared.slotTransforms;
        return { ...cleared, slotTransforms };
      }),
  };
}

/** Every deleted part put back, in one step. */
export function showAllShapes(): Action {
  return {
    label: 'Put every shape back',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) =>
        Object.keys(inputs.shapeOverrides ?? {}).reduce((next, key) => editShape(next, key, ({ hidden: _h, ...rest }) => rest), inputs),
      ),
  };
}

/**
 * One entry of a list text typed into (D-159): a pillar, a step, a number.
 *
 * The whole list is written back, so the slot's text stays the one thing the
 * Text tab shows and edits. `current` is what the design shows now (the typed
 * text or the placeholder) and `count` how many entries it draws; a numbered
 * list is written out in full — editing the third of "01" gives
 * "01, 02, 5, 04". Null takes the entry out: a word goes, a number's place
 * is left empty. Typing coalesces with the slot's own field.
 *
 * When a word leaves the list, the entries after it move up one, and so do
 * the person's changes on them (D-170): a nudge, effect, motion or part
 * change made on the third step stays on that step, now the second, rather
 * than landing on whatever is drawn third. `rows` are each entry's keys as
 * the scene draws them (`entryRows`); without them, an entry is its own key
 * alone. Changes on the entry taken out go with it, in the same undo step.
 */
export function setListItem(
  slotId: string,
  item: number,
  words: string | null,
  options: {
    readonly current: string;
    readonly count: number;
    readonly numbered: boolean;
    readonly separator?: string;
    readonly rows?: EntryRows;
  },
): Action {
  return {
    label: words === null ? 'Remove from the list' : 'Edit text',
    // Taking an entry out is a step of its own, not more of the typing before it.
    ...(words === null ? {} : { coalesceKey: `text:${slotId}` }),
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        const before = inputs.texts[slotId] ?? options.current;
        const text = withListItem(before, item, words, options);
        if (inputs.texts[slotId] === text) return inputs;
        const next = { ...inputs, texts: { ...inputs.texts, [slotId]: text } };
        const separator = options.separator ?? ',';
        const removed = !options.numbered && listEntries(text, separator).length < listEntries(before, separator).length;
        if (!removed) return next;
        const count = Math.max(options.count, listEntries(before, separator).length);
        // Entries the scene did not draw are their own key alone.
        const rows = Array.from({ length: Math.max(count, options.rows?.length ?? 0) }, (_, j) => options.rows?.[j] ?? [`text:${slotId}#${j}`]);
        return withKeysMoved(next, entryRemoval(rows, item));
      }),
  };
}

/** Each entry of a list's keys, in order (D-170): entry `j`'s own `text:<slot>#j` first. */
export type EntryRows = readonly (readonly SlotKey[])[];

/**
 * Where each key's changes go when entry `removed` leaves the list (D-170):
 * a later entry's key to the same key of the entry before it — the one that
 * differs only in its numbers, `shape:step3` to `shape:step2` — and the
 * removed entry's keys, and any left with nothing to go to, to null.
 */
export function entryRemoval(rows: EntryRows, removed: number): ReadonlyMap<SlotKey, SlotKey | null> {
  const moves = new Map<SlotKey, SlotKey | null>();
  if (removed < 0 || removed >= rows.length) return moves;
  const shape = (key: SlotKey): string => key.replace(/\d+/g, '#');
  for (let j = removed; j < rows.length; j++) {
    for (const key of rows[j] ?? []) if (!moves.has(key)) moves.set(key, null);
  }
  for (let j = removed + 1; j < rows.length; j++) {
    const into = [...(rows[j - 1] ?? [])];
    for (const key of rows[j] ?? []) {
      const at = into.findIndex((other) => shape(other) === shape(key));
      if (at < 0) continue;
      moves.set(key, into[at] ?? null);
      into.splice(at, 1);
    }
  }
  return moves;
}

/**
 * The person's per-element changes — nudges, element effects, motion and
 * part changes — with keys moved as `moves` says (null drops one). Keys not
 * named stay. The same inputs when nothing moves.
 */
function withKeysMoved(inputs: SceneInputs, moves: ReadonlyMap<SlotKey, SlotKey | null>): SceneInputs {
  if (moves.size === 0) return inputs;
  const move = <T>(record: Readonly<Record<SlotKey, T>> | undefined): Readonly<Record<SlotKey, T>> | undefined => {
    if (record === undefined || !Object.keys(record).some((key) => moves.has(key))) return record;
    const out: Record<SlotKey, T> = {};
    for (const [key, value] of Object.entries(record)) if (!moves.has(key)) out[key] = value;
    for (const [key, value] of Object.entries(record)) {
      const to = moves.get(key);
      if (to !== undefined && to !== null) out[to] = value;
    }
    return out;
  };
  let next: SceneInputs = inputs;
  const slotTransforms = move(inputs.slotTransforms) ?? {};
  if (slotTransforms !== inputs.slotTransforms) next = { ...next, slotTransforms };
  for (const field of ['elementEffects', 'slotMotion', 'shapeOverrides'] as const) {
    const before = inputs[field];
    const after = move<unknown>(before);
    if (after === before) continue;
    if (after === undefined || Object.keys(after).length === 0) {
      const { [field]: _gone, ...rest } = next;
      next = rest;
    } else {
      next = { ...next, [field]: after };
    }
  }
  return next;
}

export function setLogoOpacity(opacity: number): Action {
  return {
    label: 'Change logo opacity',
    coalesceKey: 'logoOpacity',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({
        ...inputs,
        logo: { ...inputs.logo, opacity: clamp(opacity, 0, 1) },
      })),
  };
}

export function setLogoLockup(lockup: boolean, lockupText?: string): Action {
  return {
    label: lockup ? 'Enable lockup' : 'Disable lockup',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({
        ...inputs,
        logo: {
          ...inputs.logo,
          lockup,
          ...(lockupText === undefined ? {} : { lockupText }),
        },
      })),
  };
}

export function setLockupText(lockupText: string): Action {
  return {
    label: 'Edit lockup text',
    coalesceKey: 'lockupText',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({ ...inputs, logo: { ...inputs.logo, lockupText } })),
  };
}

export function resetLogo(): Action {
  return {
    label: 'Reset logo',
    apply: (project, scope) => editInputs(project, scope, (inputs) => ({ ...inputs, logo: DEFAULT_LOGO })),
  };
}

// ── Look (§8.4) ─────────────────────────────────────────────────────────────

export function setPaletteRole(role: PaletteRole, color: string): Action {
  return {
    label: 'Change colour',
    coalesceKey: `palette:${role}`,
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({
        ...inputs,
        look: { ...inputs.look, palette: { ...inputs.look.palette, [role]: color } },
      })),
  };
}

export function applyPalette(palette: Palette): Action {
  return {
    label: 'Apply palette',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({ ...inputs, look: { ...inputs.look, palette } })),
  };
}

export function setBackground(background: BackgroundTreatment): Action {
  return {
    label: 'Change background',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({ ...inputs, look: { ...inputs.look, background } })),
  };
}

/** A photograph of the person's own behind the design (D-120). */
export function setBackgroundPicture(mediaId: string): Action {
  return {
    label: 'Background picture',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({
        ...inputs,
        look: { ...inputs.look, background: 'picture', backgroundMediaId: mediaId },
      })),
  };
}

export function setBackgroundDim(dim: number): Action {
  return {
    label: 'Change background dim',
    coalesceKey: 'backgroundDim',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({
        ...inputs,
        look: { ...inputs.look, backgroundDim: clamp(dim, 0, 1) },
      })),
  };
}

/**
 * This scene's background — treatment, picture, dim and colours — on every
 * scene of the ad (D-120), so a film keeps one backdrop from start to end.
 */
export function backgroundOnEveryScene(): Action {
  return {
    label: 'Background on every scene',
    apply: (project, scope) => {
      const from = project.scenes[scope.sceneIndex]?.inputs.look;
      if (!from) return project;
      const scenes = project.scenes.map((scene, index) => {
        if (index === scope.sceneIndex) return scene;
        const look = { ...scene.inputs.look, background: from.background, palette: { ...scene.inputs.look.palette, bg: from.palette.bg, surface: from.palette.surface } };
        const { backgroundMediaId: _picture, backgroundDim: _dim, ...rest } = look;
        return {
          ...scene,
          inputs: {
            ...scene.inputs,
            look: {
              ...rest,
              ...(from.backgroundMediaId === undefined ? {} : { backgroundMediaId: from.backgroundMediaId }),
              ...(from.backgroundDim === undefined ? {} : { backgroundDim: from.backgroundDim }),
            },
          },
        };
      });
      return { ...project, scenes };
    },
  };
}

/** One of the Style tab's looks on this scene (D-121): the same design, restyled. */
export function applyLook(restyle: LookRestyle): Action {
  return {
    label: 'Change look',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({ ...inputs, look: restyleLook(inputs.look, restyle) })),
  };
}

export function setGrain(grain: number): Action {
  return {
    label: 'Change grain',
    coalesceKey: 'grain',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({ ...inputs, look: { ...inputs.look, grain: clamp(grain, 0, 1) } })),
  };
}

export function setVignette(vignette: number): Action {
  return {
    label: 'Change vignette',
    coalesceKey: 'vignette',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({
        ...inputs,
        look: { ...inputs.look, vignette: clamp(vignette, 0, 1) },
      })),
  };
}

export function setSpeed(speed: number): Action {
  return {
    label: 'Change speed',
    coalesceKey: 'speed',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({ ...inputs, look: { ...inputs.look, speed: clamp(speed, 0.25, 3) } })),
  };
}

/**
 * The pace beside Play (D-183): every scene of the video, or the image's
 * design, at one speed. A choice of Calm, Steady or Lively is one undo step;
 * a drag of the fine slider (`drag`) is one too, sealed on release as any
 * slider's is. Scenes at different speeds are all set, so "Mixed" goes.
 */
export function setPace(speed: number, options: { readonly drag?: boolean } = {}): Action {
  const value = clamp(speed, 0.25, 3);
  return {
    label: 'Change pace',
    ...(options.drag ? { coalesceKey: 'pace' } : {}),
    apply: (project) => {
      if (project.scenes.every((scene) => scene.inputs.look.speed === value)) return project;
      const scenes = project.scenes.map((scene) =>
        scene.inputs.look.speed === value ? scene : { ...scene, inputs: { ...scene.inputs, look: { ...scene.inputs.look, speed: value } } });
      return { ...project, scenes, updatedAt: Date.now() };
    },
  };
}

export function setCornerRadius(cornerRadius: number): Action {
  return {
    label: 'Change corner radius',
    coalesceKey: 'cornerRadius',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({
        ...inputs,
        look: { ...inputs.look, cornerRadius: clamp(cornerRadius, 0, 160) },
      })),
  };
}

// ── Scene and project ───────────────────────────────────────────────────────

/**
 * Switches a scene to another template.
 *
 * Takes the new template's photo slots so the scene's photo list can be
 * reconciled in the same step. Without that, moving a four-photo scene onto a
 * one-slot template left four photos in the document: the renderer coped —
 * `fillSlots` takes the first — but the inspector's stepper read "4 of 1", and
 * three unused photographs were carried into every export's media transfer.
 *
 * The count is clamped into the new range rather than reset to its default, so
 * a deliberate choice survives a template change wherever it still can.
 */
export function setTemplate(
  templateId: string,
  options?: { durationMs?: number; photoSlots?: { min: number; max: number; default?: number }; look?: LookRestyle },
): Action {
  return {
    label: 'Change template',
    apply: (project, scope) => forgetPictureOnNewDesign(project, editScene(project, scope, (scene) => {
        if (scene.templateId === templateId) return scene;

        const durationMs = options?.durationMs;
        const restyle = options?.look;
        const inputs = withoutPartChanges(scene.inputs);
        const next: Scene = {
          ...scene,
          templateId,
          ...(durationMs === undefined ? {} : { durationMs }),
          inputs: restyle === undefined ? inputs : { ...inputs, look: restyleLook(inputs.look, restyle) },
        };

        // Samples from the new design's own set (D-184); the person's photos stay.
        const pool = designSamples(templateId);
        const redealt = redealSamples(scene.inputs.photos, pool);
        const slots = options?.photoSlots;
        const photos = slots ? fitPhotos(redealt, slots, pool) : redealt;
        return photos === scene.inputs.photos
          ? next
          : { ...next, inputs: { ...next.inputs, photos } };
      })),
  };
}

/**
 * A design's parts are its own (D-170). `shape:pill` in one design and
 * `shape:pill` in another are different shapes that happen to share a name,
 * so a part's colour, outline, deletion, nudge, effects and motion are kept
 * only while the design is the same: on a change of design they go, in the
 * same undo step. Words, photos and their changes carry on as before — a
 * text slot's id means the same thing in every design (the headline is the
 * headline), so its words and its style in Text stay, as D-098 has it.
 */
function withoutPartChanges(inputs: SceneInputs): SceneInputs {
  const moves = new Map<SlotKey, null>();
  for (const record of [inputs.slotTransforms, inputs.elementEffects, inputs.slotMotion]) {
    for (const key of Object.keys(record ?? {})) if (parseSlotKey(key)?.kind === 'shape') moves.set(key, null);
  }
  const moved = withKeysMoved(inputs, moves);
  if (moved.shapeOverrides === undefined) return moved;
  const { shapeOverrides: _parts, ...rest } = moved;
  return rest;
}

/**
 * A frame chosen in one design means nothing in another (D-163): a new
 * design rests on its own picture moment until the person picks again.
 */
function forgetPictureOnNewDesign(before: Project, after: Project): Project {
  if (after.pictureAtMs === undefined || after.scenes[0]?.templateId === before.scenes[0]?.templateId) return after;
  const { pictureAtMs: _chosen, ...rest } = after;
  return rest;
}

/**
 * The frame an image rests on and saves as its picture (D-163): "Use this
 * frame" with the time paused on, or null for "Reset" — back to the design's
 * own picture moment. One undo step; saved with the project.
 */
export function setPictureMoment(atMs: number | null): Action {
  return {
    label: atMs === null ? 'Reset the picture' : 'Use this frame',
    apply: (project) => {
      if (atMs === null || !Number.isFinite(atMs)) {
        if (project.pictureAtMs === undefined) return project;
        const { pictureAtMs: _chosen, ...rest } = project;
        return { ...rest, updatedAt: Date.now() };
      }
      const next = Math.max(0, Math.round(atMs));
      return project.pictureAtMs === next ? project : { ...project, pictureAtMs: next, updatedAt: Date.now() };
    },
  };
}

/**
 * Brings a photo list inside a template's declared slot range.
 *
 * Spots the new design needs beyond the ones the scene had show samples it is
 * not already showing, as the stepper's do (D-152) — never repeats of the
 * person's photo. A scene with no spots at all, such as one moving off a
 * design of words alone, starts on the new design's own number of samples
 * (`default`) rather than drawing empty frames: samples are fetched when a
 * scene names them, so these ids are never strangers to the media store.
 *
 * The new design's own number of spots is where it starts (D-185), as a link
 * to it opens: a design draws at least that many photographs, cycling
 * through what it has, so the team's six people from four spots showed two
 * faces twice. A scene of samples alone takes exactly that number; one with
 * the person's photos keeps every spot it has and grows with samples to
 * that number if it has fewer.
 */
export function fitPhotos(
  photos: readonly PhotoInput[],
  slots: { min: number; max: number; default?: number },
  pool: readonly string[],
): readonly PhotoInput[] {
  const own = photos.some((spot) => !isSampleSpot(spot.mediaId));
  const natural = slots.default;
  const wanted = natural === undefined
    ? (photos.length === 0 ? slots.min : photos.length)
    : own ? Math.max(photos.length, natural) : natural;
  const target = Math.round(clamp(wanted, slots.min, slots.max));
  if (target === photos.length) return photos;
  if (target < photos.length) return shrunk(photos, target);
  return grownWithSamples(photos, target, pool);
}

export function setDuration(durationMs: number, bounds: { min: number; max: number }): Action {
  return {
    label: 'Change duration',
    coalesceKey: 'duration',
    apply: (project, scope) =>
      editScene(project, scope, (scene) => {
        const next = Math.round(clamp(durationMs, bounds.min, bounds.max));
        return scene.durationMs === next ? scene : { ...scene, durationMs: next };
      }),
  };
}

export function setAspect(aspect: Project['aspect']): Action {
  return {
    label: 'Change aspect',
    apply: (project) =>
      project.aspect === aspect ? project : { ...project, aspect, updatedAt: Date.now() },
  };
}

/** The caption posted with the design (D-191): one undo step per run of typing, saved with the project. */
export function setCaption(caption: string): Action {
  return {
    label: 'Edit caption',
    coalesceKey: 'caption',
    apply: (project) => {
      if ((project.caption ?? '') === caption) return project;
      if (caption === '') {
        const { caption: _old, ...rest } = project;
        return { ...rest, updatedAt: Date.now() };
      }
      return { ...project, caption, updatedAt: Date.now() };
    },
  };
}

export function renameProject(name: string): Action {
  return {
    label: 'Rename project',
    coalesceKey: 'projectName',
    apply: (project) => (project.name === name ? project : { ...project, name, updatedAt: Date.now() }),
  };
}

// ── Scene sequencing (§1.2, M5) ─────────────────────────────────────────────

/**
 * A scene's duration is clamped against its own template's bounds by the
 * caller; these actions only guard the invariants the *document* owns — the
 * first scene never carries a transitionIn (D-004), and a project always has
 * at least one scene.
 */
function withFirstTransitionCleared(scenes: readonly Scene[]): Scene[] {
  return scenes.map((scene, i) =>
    i === 0 && scene.transitionIn !== null ? { ...scene, transitionIn: null } : scene,
  );
}

function withScenes(project: Project, scenes: readonly Scene[]): Project {
  if (scenes.length === 0) return project;
  return { ...project, scenes: withFirstTransitionCleared(scenes), updatedAt: Date.now() };
}

export const DEFAULT_TRANSITION: Transition = { kind: 'crossFade', durationMs: 600 };

export function addScene(scene: Scene, atIndex?: number): Action {
  return {
    label: 'Add scene',
    apply: (project) => {
      const scenes = [...project.scenes];
      const at = atIndex === undefined ? scenes.length : Math.max(0, Math.min(atIndex, scenes.length));
      // Anything but the first scene arrives with a transition, because a hard
      // cut between two unrelated templates is the one thing an ad never wants
      // by default.
      // A video at one pace (D-183) takes a new scene at that pace too, so
      // choosing Calm once holds for scenes added after.
      const pace = filmSpeed(project.scenes);
      const paced = pace === null || pace === scene.inputs.look.speed
        ? scene
        : { ...scene, inputs: { ...scene.inputs, look: { ...scene.inputs.look, speed: pace } } };
      scenes.splice(at, 0, at === 0 ? { ...paced, transitionIn: null } : { ...paced, transitionIn: DEFAULT_TRANSITION });
      return withScenes(project, scenes);
    },
  };
}

/**
 * A saved image as a scene, with its layers (D-155): words from + Add text and
 * extra photos come along, moved to where the new scene starts and cut to its
 * length, so the scene is the image as it was made, animated. One undo step.
 * `layers` are in the image's own time; each gets a new id, since a copy of a
 * project shares its layers' ids with the original.
 */
export function addSceneWithLayers(scene: Scene, layers: readonly Overlay[], atIndex: number): Action {
  const add = addScene(scene, atIndex);
  return {
    label: add.label,
    apply: (project, scope) => {
      const next = add.apply(project, scope);
      const at = next.scenes.findIndex((s) => s.id === scene.id);
      const span = sceneSpans(next.scenes)[at];
      if (!span || layers.length === 0) return next;
      const moved = layersInSpan(layers, { fromMs: 0, toMs: span.endMs - span.startMs }, span.startMs)
        .map((overlay) => ({ ...overlay, id: newId('ovl') }));
      return { ...next, overlays: [...next.overlays, ...placeAmong(next.overlays, moved)] };
    },
  };
}

export function duplicateScene(index: number): Action {
  return {
    label: 'Duplicate scene',
    apply: (project) => {
      const source = project.scenes[index];
      if (!source) return project;
      const scenes = [...project.scenes];
      scenes.splice(index + 1, 0, { ...source, id: newId('scn'), transitionIn: source.transitionIn ?? DEFAULT_TRANSITION });
      return withScenes(project, scenes);
    },
  };
}

export function removeScene(index: number): Action {
  return {
    label: 'Remove scene',
    apply: (project) => {
      // §5: a project always has a scene. Removing the last one would leave the
      // renderer with nothing to resolve and the inspector with nothing to edit.
      if (project.scenes.length <= 1) return project;
      const scenes = project.scenes.filter((_, i) => i !== index);
      return scenes.length === project.scenes.length ? project : withScenes(project, scenes);
    },
  };
}

export function moveScene(from: number, to: number): Action {
  return {
    label: 'Reorder scenes',
    apply: (project) => {
      const scenes = [...project.scenes];
      if (from === to || from < 0 || from >= scenes.length || to < 0 || to >= scenes.length) return project;
      const [moved] = scenes.splice(from, 1);
      if (!moved) return project;
      scenes.splice(to, 0, moved);
      return withScenes(project, scenes);
    },
  };
}

/**
 * Drops whatever does not fit inside the free tier's cap (§12).
 *
 * The spec's own words for the offer: "remove this scene to keep working with
 * the first 30 seconds" of a video (D-183) — so afterwards the project has to actually *be*
 * inside the cap. Keeping the scene that straddles it left the piece over
 * length and the banner still up, which makes the button look broken.
 *
 * At least one scene always survives, because a project without one has
 * nothing to render, and a single scene longer than the cap is the user's own
 * to shorten.
 */
export function trimToLimit(maxDurationMs: number): Action {
  return {
    label: 'Remove the scenes past the limit',
    apply: (project) => {
      const kept: Scene[] = [];
      let elapsed = 0;

      for (const scene of project.scenes) {
        // D-004: a transition overlaps its neighbours, so it does not add time.
        const next = elapsed + sceneLengthMs(scene) - (scene.transitionIn?.durationMs ?? 0);
        if (kept.length > 0 && next > maxDurationMs) break;
        kept.push(scene);
        elapsed = next;
      }

      if (kept.length === project.scenes.length) return project;

      // The first scene never carries a transition (D-004).
      const first = kept[0];
      const scenes = first ? [{ ...first, transitionIn: null }, ...kept.slice(1)] : kept;
      return {
        ...project,
        scenes,
        overlays: project.overlays.filter((overlay) => overlay.startMs < maxDurationMs),
      };
    },
  };
}

export function setSceneTransition(index: number, patch: Partial<Transition>): Action {
  return {
    label: 'Change transition',
    coalesceKey: `transition:${index}`,
    apply: (project) =>
      editSceneAt(project, index, (scene) => {
        // The first scene has nothing to transition from (D-004), so the
        // control is hidden there and the action is a no-op if it is reached.
        if (index === 0) return scene;
        const base = scene.transitionIn ?? DEFAULT_TRANSITION;
        const kind: TransitionKind = patch.kind ?? base.kind;
        const durationMs = Math.round(clamp(patch.durationMs ?? base.durationMs, 80, 2_000));
        const direction = patch.direction ?? base.direction;
        return {
          ...scene,
          transitionIn: { kind, durationMs, ...(direction === undefined ? {} : { direction }) },
        };
      }),
  };
}

export function setSceneDurationAt(index: number, durationMs: number, bounds: { min: number; max: number }): Action {
  return {
    label: 'Change scene length',
    coalesceKey: `sceneDuration:${index}`,
    apply: (project) =>
      editSceneAt(project, index, (scene) => {
        const next = Math.round(clamp(durationMs, bounds.min, bounds.max));
        return scene.durationMs === next ? scene : { ...scene, durationMs: next };
      }),
  };
}

/**
 * Replaces the whole scene list from an expanded ad template (D-013).
 *
 * One action rather than N addScene calls so it is one undo step: a user who
 * picks the wrong ad template wants ⌘Z to put back what they had, not to peel
 * scenes off one at a time.
 */
export function applyAdTemplate(scenes: readonly Scene[], sourceAdTemplateId: string): Action {
  return {
    label: 'Apply ad template',
    apply: (project) =>
      scenes.length === 0
        ? project
        : {
            ...project,
            mode: 'motionAd',
            scenes: withFirstTransitionCleared(scenes),
            sourceAdTemplateId,
            updatedAt: Date.now(),
          },
  };
}

/**
 * A copy under a new id, sharing the same media.
 *
 * The document holds only ids (§5), so duplicating is genuinely cheap — the
 * photographs are not copied, they are referred to twice. That is also why the
 * media store is keyed by `mediaId` across projects rather than per project.
 */
export function duplicateProject(project: Project): Project {
  return { ...project, id: newId('prj'), name: copyName(project.name), createdAt: Date.now(), updatedAt: Date.now() };
}

export function setMode(mode: ProjectMode): Action {
  return {
    label: `Switch to ${MODE_LABEL[mode]}`,
    apply: (project) => {
      if (project.mode === mode) return project;

      if (mode === 'motionAd') {
        return { ...project, mode, updatedAt: Date.now() };
      }

      // §5: showcase has exactly one scene and no music. Scene 1 is the one
      // kept (D-168, superseding D-155's selected scene): "let the available
      // scene be scene 1". The person is asked first, and it is one undo step.
      const kept = project.scenes[0];
      const span = sceneSpans(project.scenes)[0];
      if (!kept || !span) return project;

      // The layers over that scene come too, moved to its start (D-155): the
      // words and photos on top are part of the picture.
      const overlays = layersInSpan(project.overlays, { fromMs: span.startMs, toMs: span.endMs }, 0);
      const { sourceAdTemplateId: _dropped, effects: _timelineFx, ...rest } = project;
      return {
        ...rest,
        mode,
        scenes: [{ ...kept, transitionIn: null }],
        overlays: compactTracks(overlays),
        audio: [],
        updatedAt: Date.now(),
      };
    },
  };
}

// ── Overlays (§3C, §1.2) ────────────────────────────────────────────────────

/** What an undo step calls each kind of layer: "Undo Add shape". */
const LAYER_NOUN: Readonly<Record<OverlayContent['kind'], string>> = {
  photo: 'photo overlay',
  text: 'text overlay',
  customMedia: 'media overlay',
  shape: 'shape',
  sticker: 'sticker',
  counter: 'number',
};

export function addOverlay(overlay: Overlay): Action {
  return {
    label: `Add ${LAYER_NOUN[overlay.content.kind]}`,
    apply: (project) => ({
      ...project,
      overlays: [...project.overlays, overlay],
      updatedAt: Date.now(),
    }),
  };
}

export function removeOverlay(id: string): Action {
  return {
    label: 'Delete layer',
    apply: (project) => {
      const overlays = project.overlays.filter((o) => o.id !== id);
      // An emptied layer closes up, so deleting the last thing on L2 does not
      // leave a blank row between L1 and L3 (D-103).
      return overlays.length === project.overlays.length
        ? project
        : { ...project, overlays: compactTracks(overlays), updatedAt: Date.now() };
    },
  };
}

export function setOverlayTime(id: string, startMs: number, endMs: number): Action {
  return {
    label: 'Move overlay',
    coalesceKey: `overlayTime:${id}`,
    apply: (project) =>
      editOverlay(project, id, (overlay) => {
        const start = Math.max(0, Math.round(startMs));
        // A minimum length, or a clip can be dragged to nothing and then never
        // grabbed again because it has no width to grab.
        const end = Math.max(start + 200, Math.round(endMs));
        return overlay.startMs === start && overlay.endMs === end
          ? overlay
          : { ...overlay, startMs: start, endMs: end };
      }),
  };
}

/**
 * Stacking, for an overlay.
 *
 * §6.4 draws overlays by track and then by their position in the list, so
 * both have to move: the track is the coarse control the timeline already
 * shows as lanes, and the list position settles ties inside one. Doing only
 * the track would leave two overlays on the same lane stuck in whatever order
 * they were added, which is exactly the case where someone reaches for this.
 */
export function arrangeOverlay(id: string, to: 'front' | 'back'): Action {
  return {
    label: to === 'front' ? 'Bring to front' : 'Send to back',
    apply: (project) => {
      const overlay = project.overlays.find((o) => o.id === id);
      if (!overlay) return project;

      const others = project.overlays.filter((o) => o.id !== id);
      const wanted =
        to === 'front'
          ? Math.min(MAX_OVERLAY_TRACK, Math.max(0, ...others.map((o) => o.track)))
          : 0;
      const ordered = to === 'front' ? [...others, { ...overlay, track: wanted }] : [{ ...overlay, track: wanted }, ...others];
      // Never on top of a neighbour in the same row: if the front (or back)
      // layer is busy at this moment, it gets the nearest one that is not.
      const settled = settleTrack(ordered, id, wanted, overlay.track);
      const placed = ordered.map((o) => (o.id === id ? { ...o, track: settled } : o));
      return { ...project, overlays: compactTracks(placed), updatedAt: Date.now() };
    },
  };
}

export function setOverlayTrack(id: string, track: number): Action {
  return {
    label: 'Change overlay track',
    apply: (project) =>
      editOverlay(project, id, (overlay) => {
        const next = Math.max(0, Math.round(track));
        return overlay.track === next ? overlay : { ...overlay, track: next };
      }),
  };
}

export function setOverlayTransform(id: string, patch: PropValues): Action {
  return {
    label: 'Move overlay',
    coalesceKey: `overlayTransform:${id}`,
    apply: (project) =>
      editOverlay(project, id, (overlay) => ({
        ...overlay,
        transform: { ...overlay.transform, ...patch },
      })),
  };
}

/** Matches the timeline's row cap; nothing is ever pushed past it. */
const MAX_OVERLAY_TRACK = MAX_TRACKS - 1;

// ── Layers on the timeline (D-103) ─────────────────────────────────────────

/**
 * A clip dragged on the timeline: along it, and between layers.
 *
 * Shares its coalesce key with `setOverlayTime` and `settleOverlay`, so a
 * whole drag — however many rows it crosses, and wherever it finally settles —
 * is one undo step.
 */
export function moveOverlayClip(id: string, startMs: number, endMs: number, track: number): Action {
  return {
    label: 'Move layer',
    coalesceKey: `overlayTime:${id}`,
    apply: (project) =>
      editOverlay(project, id, (overlay) => {
        const start = Math.max(0, Math.round(startMs));
        const end = Math.max(start + 200, Math.round(endMs));
        const row = Math.max(0, Math.min(MAX_OVERLAY_TRACK, Math.round(track)));
        return overlay.startMs === start && overlay.endMs === end && overlay.track === row
          ? overlay
          : { ...overlay, startMs: start, endMs: end, track: row };
      }),
  };
}

/** The end of a drag: off anything it landed on, and with empty layers closed up. */
export function settleOverlay(id: string, originalTrack: number): Action {
  return {
    label: 'Move layer',
    coalesceKey: `overlayTime:${id}`,
    apply: (project) => {
      const overlay = project.overlays.find((o) => o.id === id);
      if (!overlay) return project;
      const track = settleTrack(project.overlays, id, overlay.track, originalTrack);
      const moved = track === overlay.track
        ? project.overlays
        : project.overlays.map((o) => (o.id === id ? { ...o, track } : o));
      const overlays = compactTracks(moved);
      return overlays === project.overlays ? project : { ...project, overlays, updatedAt: Date.now() };
    },
  };
}

/** Up or down one layer, around anything in the way. */
export function moveOverlayLayer(id: string, delta: 1 | -1): Action {
  return {
    label: delta > 0 ? 'Move up a layer' : 'Move down a layer',
    apply: (project) => {
      const overlay = project.overlays.find((o) => o.id === id);
      if (!overlay) return project;
      // The next layer that way with room, skipping any that are busy at this
      // moment — up may open a new layer at the top; down stops at L1.
      const ceiling = Math.min(MAX_OVERLAY_TRACK, usedTracks(project.overlays));
      let track = overlay.track + delta;
      while (track >= 0 && track <= ceiling && overlapsOn(project.overlays, track, overlay.startMs, overlay.endMs, id)) {
        track += delta;
      }
      if (track < 0 || track > ceiling) return project;
      const moved = project.overlays.map((o) => (o.id === id ? { ...o, track } : o));
      return { ...project, overlays: compactTracks(moved), updatedAt: Date.now() };
    },
  };
}

/** A copy straight after the original, on its layer if there is room there. */
export function duplicateOverlay(id: string, durationMs: number): Action {
  return {
    label: 'Duplicate layer',
    apply: (project) => {
      const source = project.overlays.find((o) => o.id === id);
      if (!source) return project;
      const length = source.endMs - source.startMs;
      const spot = placeNew(project.overlays, {
        atMs: source.endMs,
        lengthMs: length,
        durationMs: Math.max(durationMs, source.endMs + length),
        preferTrack: source.track,
      });
      const copy: Overlay = { ...source, id: newId('ovl'), track: spot.track, startMs: spot.startMs, endMs: spot.endMs };
      return { ...project, overlays: [...project.overlays, copy], updatedAt: Date.now() };
    },
  };
}

/** How close two keyframes have to be to count as the same moment. */
export const POSE_TOLERANCE_MS = 60;

/**
 * Turns an overlay's motion path on or off.
 *
 * Switching on seeds a single pose from wherever the overlay already sits, so
 * nothing moves and nothing is lost — one keyframe is the same picture as no
 * keyframes. Switching off freezes it where the playhead is, which is the
 * position the user is actually looking at when they decide they have had
 * enough of animating it.
 */
export function setOverlayAnimated(id: string, animated: boolean, atMs: number): Action {
  return {
    label: animated ? 'Animate overlay' : 'Stop animating overlay',
    apply: (project) =>
      editOverlay(project, id, (overlay) => {
        if (animated) {
          if (isAnimated(overlay)) return overlay;
          return { ...overlay, poses: [{ atMs: 0, transform: { ...overlay.transform } }] };
        }
        const frozen = poseAt(overlay, atMs);
        const { poses: _poses, ...rest } = overlay;
        return { ...rest, transform: frozen };
      }),
  };
}

/**
 * Gives an overlay a motion running from `atMs` for the default length.
 *
 * Both ends start as the pose the overlay already holds, so adding a motion
 * changes nothing until the element is moved at one end of it — which is the
 * point: the bar appears on the timeline first, and the destination is set by
 * dragging the thing itself.
 */
export function addOverlayMotion(id: string, atMs: number): Action {
  return {
    label: 'Add motion',
    apply: (project) =>
      editOverlay(project, id, (overlay) => {
        const limit = Math.max(MIN_MOTION_MS, overlay.endMs - overlay.startMs);
        const span = newSpan(Math.max(0, atMs), limit);
        const held = poseAt(overlay, span.startMs);
        return {
          ...overlay,
          poses: [
            { atMs: span.startMs, transform: { ...held } },
            { atMs: span.endMs, transform: { ...held } },
          ],
        };
      }),
  };
}

/** Slides or stretches an overlay's motion on the timeline. */
export function reshapeOverlayMotion(
  id: string,
  change: { move: number } | { edge: 'start' | 'end'; toMs: number },
): Action {
  return {
    label: 'move' in change ? 'Move motion' : 'Change motion length',
    coalesceKey: `overlayMotion:${id}`,
    apply: (project) =>
      editOverlay(project, id, (overlay) => {
        const poses = overlay.poses ?? [];
        const span = spanOf(poses.map((pose) => pose.atMs));
        if (!span) return overlay;

        const limit = Math.max(MIN_MOTION_MS, overlay.endMs - overlay.startMs);
        const next =
          'move' in change
            ? movedSpan(span, change.move, limit)
            : resizedSpan(span, change.edge, change.toMs, limit);

        return { ...overlay, poses: retimed(poses, span, next, (pose) => pose.atMs, (pose, atMs) => ({ ...pose, atMs })) };
      }),
  };
}

/** The same, for one of the template's own elements. */
export function addSlotMotion(key: SlotKey, atMs: number, sceneMs: number): Action {
  return {
    label: 'Add motion',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        const current = inputs.slotTransforms[key] ?? NO_SLOT_TRANSFORM;
        const span = newSpan(Math.max(0, atMs), Math.max(MIN_MOTION_MS, sceneMs));
        const held = nudgeAt(current, span.startMs);
        return {
          ...inputs,
          slotTransforms: {
            ...inputs.slotTransforms,
            [key]: {
              ...current,
              poses: [
                { ...held, atMs: span.startMs },
                { ...held, atMs: span.endMs },
              ],
            },
          },
        };
      }),
  };
}

export function reshapeSlotMotion(
  key: SlotKey,
  sceneMs: number,
  change: { move: number } | { edge: 'start' | 'end'; toMs: number },
): Action {
  return {
    label: 'move' in change ? 'Move motion' : 'Change motion length',
    coalesceKey: `slotMotion:${key}`,
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        const current = inputs.slotTransforms[key];
        const poses = current?.poses ?? [];
        const span = spanOf(poses.map((pose) => pose.atMs));
        if (!current || !span) return inputs;

        const limit = Math.max(MIN_MOTION_MS, sceneMs);
        const next =
          'move' in change
            ? movedSpan(span, change.move, limit)
            : resizedSpan(span, change.edge, change.toMs, limit);

        return {
          ...inputs,
          slotTransforms: {
            ...inputs.slotTransforms,
            [key]: {
              ...current,
              poses: retimed(poses, span, next, (pose) => pose.atMs, (pose, atMs) => ({ ...pose, atMs })),
            },
          },
        };
      }),
  };
}

export function setSlotEasing(key: SlotKey, easing: OverlayEasing): Action {
  return {
    label: 'Change motion style',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        const current = inputs.slotTransforms[key] ?? NO_SLOT_TRANSFORM;
        return {
          ...inputs,
          slotTransforms: { ...inputs.slotTransforms, [key]: { ...current, easing } },
        };
      }),
  };
}

/**
 * Maps pose times from one span onto another.
 *
 * The ends land exactly on the new ends; anything between keeps its position
 * *proportionally*, so stretching a three-point path stretches the whole path
 * rather than dragging one end away from a stationary middle.
 */
function retimed<T>(
  poses: readonly T[],
  from: { startMs: number; endMs: number },
  to: { startMs: number; endMs: number },
  timeOf: (pose: T) => number,
  withTime: (pose: T, atMs: number) => T,
): readonly T[] {
  const fromLength = Math.max(1, from.endMs - from.startMs);
  const toLength = to.endMs - to.startMs;

  return poses
    .map((pose) => {
      const ratio = (timeOf(pose) - from.startMs) / fromLength;
      return withTime(pose, Math.round(to.startMs + ratio * toLength));
    })
    .sort((a, b) => timeOf(a) - timeOf(b));
}

export function setOverlayEasing(id: string, easing: OverlayEasing): Action {
  return {
    label: 'Change overlay easing',
    apply: (project) => editOverlay(project, id, (overlay) => ({ ...overlay, easing })),
  };
}

/**
 * Writes a keyframe at `atMs`, creating one if there is not already one there.
 *
 * The new pose is seeded from everything the overlay is *already* doing at
 * that moment and then patched, rather than from the patch alone. Otherwise
 * dropping a keyframe to move something sideways would snap its size, rotation
 * and opacity to their defaults at the same instant — the classic way a
 * keyframe editor surprises someone who only wanted to nudge one thing.
 */
export function setOverlayPose(id: string, atMs: number, patch: PropValues): Action {
  return {
    label: 'Move overlay',
    // Per moment as well as per overlay: dragging at one keyframe and then at
    // another is two undo steps, which is what it looks like from outside.
    coalesceKey: `overlayPose:${id}:${Math.round(atMs / POSE_TOLERANCE_MS)}`,
    apply: (project) =>
      editOverlay(project, id, (overlay) => {
        const at = Math.max(0, Math.round(atMs));
        const seeded: OverlayPose = { atMs: at, transform: { ...poseAt(overlay, at), ...patch } };

        const poses = overlay.poses ?? [{ atMs: 0, transform: { ...overlay.transform } }];
        const existing = poseIndexAt({ ...overlay, poses }, at, POSE_TOLERANCE_MS);

        const next =
          existing >= 0
            ? poses.map((pose, index) =>
                index === existing ? { ...seeded, atMs: pose.atMs } : pose,
              )
            : [...poses, seeded].sort((a, b) => a.atMs - b.atMs);

        return { ...overlay, poses: next };
      }),
  };
}

/**
 * Removes the keyframe at `atMs`.
 *
 * Taking away the last one turns animation off rather than leaving an overlay
 * animated by an empty path, which would have no defined position at all.
 */
export function removeOverlayPose(id: string, atMs: number): Action {
  return {
    label: 'Remove keyframe',
    apply: (project) =>
      editOverlay(project, id, (overlay) => {
        const index = poseIndexAt(overlay, atMs, POSE_TOLERANCE_MS);
        if (index < 0) return overlay;

        const remaining = (overlay.poses ?? []).filter((_, at) => at !== index);
        if (remaining.length === 0) {
          const frozen = poseAt(overlay, atMs);
          const { poses: _poses, ...rest } = overlay;
          return { ...rest, transform: frozen };
        }
        return { ...overlay, poses: remaining };
      }),
  };
}

export function setOverlayAnim(id: string, which: 'enter' | 'exit', preset: AnimPreset): Action {
  return {
    label: which === 'enter' ? 'Change entrance' : 'Change exit',
    apply: (project) =>
      editOverlay(project, id, (overlay) =>
        which === 'enter' ? { ...overlay, enterAnim: preset } : { ...overlay, exitAnim: preset },
      ),
  };
}

export function setOverlayText(id: string, text: string): Action {
  return {
    label: 'Edit overlay text',
    coalesceKey: `overlayText:${id}`,
    apply: (project) =>
      editOverlay(project, id, (overlay) =>
        overlay.content.kind === 'text'
          ? { ...overlay, content: { ...overlay.content, text } }
          : overlay,
      ),
  };
}

export function setOverlayMedia(id: string, mediaId: string): Action {
  return {
    label: 'Change overlay media',
    apply: (project) =>
      editOverlay(project, id, (overlay) =>
        overlay.content.kind === 'photo' || overlay.content.kind === 'customMedia'
          // A video's sound settings stay with the layer when its clip is swapped (D-163).
          ? { ...overlay, content: { ...overlay.content, mediaId } }
          : overlay,
      ),
  };
}

/**
 * A video layer's volume (D-163), in dB from −40 to +6; 0 is as recorded.
 * A drag on the slider is one undo step, like `setAudioGain`.
 */
export function setVideoVolume(id: string, volumeDb: number): Action {
  return {
    label: 'Change video volume',
    coalesceKey: `videoVolume:${id}`,
    apply: (project) =>
      editOverlay(project, id, (overlay) => {
        if (overlay.content.kind !== 'customMedia' || !Number.isFinite(volumeDb)) return overlay;
        const next = Math.round(clamp(volumeDb, VIDEO_VOLUME_MIN_DB, VIDEO_VOLUME_MAX_DB) * 10) / 10;
        return (overlay.content.volumeDb ?? 0) === next ? overlay : { ...overlay, content: { ...overlay.content, volumeDb: next } };
      }),
  };
}

/** Mutes a video layer's sound, or brings it back at the volume it had (D-163). */
export function setVideoMuted(id: string, muted: boolean): Action {
  return {
    label: muted ? 'Mute video' : 'Unmute video',
    apply: (project) =>
      editOverlay(project, id, (overlay) => {
        if (overlay.content.kind !== 'customMedia' || (overlay.content.muted === true) === muted) return overlay;
        const { muted: _was, ...rest } = overlay.content;
        return { ...overlay, content: muted ? { ...rest, muted: true } : rest };
      }),
  };
}

export function setOverlayTextStyle(
  id: string,
  patch: Partial<TextStyle>,
  options?: { label?: string; coalesceKey?: string },
): Action {
  return {
    label: options?.label ?? 'Change overlay style',
    ...(options?.coalesceKey === undefined ? {} : { coalesceKey: options.coalesceKey }),
    apply: (project) =>
      editOverlay(project, id, (overlay) =>
        // A number's figure is styled by the same controls as words (D-158).
        overlay.content.kind === 'text' || overlay.content.kind === 'counter'
          ? { ...overlay, content: { ...overlay.content, style: { ...overlay.content.style, ...patch } } }
          : overlay,
      ),
  };
}

// ── Elements: shapes, stickers and numbers (D-158) ─────────────────────────

/**
 * Gives an overlay new content — another sticker, a preset — keeping where it
 * is, when it shows, how it moves and its effects. `kind` follows the content.
 */
export function setOverlayContent(id: string, content: OverlayContent, label = 'Change element'): Action {
  return {
    label,
    apply: (project) => editOverlay(project, id, (overlay) => ({ ...overlay, kind: content.kind, content })),
  };
}

type ElementKind = 'shape' | 'sticker' | 'counter';
export type ElementPatch<K extends ElementKind> = Partial<Omit<Extract<OverlayContent, { kind: K }>, 'kind'>>;

/**
 * Changes some of an element's settings — a shape's fill, a sticker's words,
 * where a number counts to. Does nothing to an overlay of another kind, so a
 * control left over from the last selection cannot turn a photo into a star.
 */
export function patchOverlayContent<K extends ElementKind>(
  id: string,
  kind: K,
  patch: ElementPatch<K>,
  options?: { label?: string; coalesceKey?: string },
): Action {
  return {
    label: options?.label ?? 'Change element',
    ...(options?.coalesceKey === undefined ? {} : { coalesceKey: options.coalesceKey }),
    apply: (project) =>
      editOverlay(project, id, (overlay) => {
        if (overlay.content.kind !== kind) return overlay;
        const content = { ...overlay.content, ...patch } as OverlayContent;
        return { ...overlay, content };
      }),
  };
}

/** A shape's box, as fractions of the short edge: never so small it cannot be grabbed, never past three frames. */
const MIN_SHAPE_SIDE = 0.01;
const MAX_SHAPE_SIDE = 3;

/**
 * A shape resized from a side or a corner on the picture: its own box
 * changes, not its scale, so its outline keeps its width and its corners
 * stay round as it stretches. Where it sits changes in the same step, as it
 * would for anything else resized from one edge.
 *
 * Shares its coalesce key with the moves (`setOverlayTransform`, or
 * `setOverlayPose` at the same moment), so a drag that moves and resizes is
 * one undo step.
 */
export function setShapeBox(
  id: string,
  size: { readonly w: number; readonly h: number },
  placement: { readonly x: number; readonly y: number },
  poseAtMs: number | null,
): Action {
  const move = poseAtMs === null ? setOverlayTransform(id, placement) : setOverlayPose(id, poseAtMs, placement);
  return {
    label: 'Resize shape',
    ...(move.coalesceKey === undefined ? {} : { coalesceKey: move.coalesceKey }),
    apply: (project, scope) => {
      if (project.overlays.find((o) => o.id === id)?.content.kind !== 'shape') return project;
      const w = clamp(size.w, MIN_SHAPE_SIDE, MAX_SHAPE_SIDE);
      const h = clamp(size.h, MIN_SHAPE_SIDE, MAX_SHAPE_SIDE);
      const sized = editOverlay(project, id, (overlay) =>
        overlay.content.kind !== 'shape' || (overlay.content.w === w && overlay.content.h === h)
          ? overlay
          : { ...overlay, content: { ...overlay.content, w, h } },
      );
      return move.apply(sized, scope);
    },
  };
}

/** Factories, so the timeline's three "Add …" buttons agree on the defaults. */
export function makeOverlay(
  content: OverlayContent,
  options: { startMs: number; endMs: number; track: number },
): Overlay {
  return {
    id: newId('ovl'),
    track: options.track,
    startMs: options.startMs,
    endMs: options.endMs,
    kind: content.kind,
    content,
    // Centred, at the overlay's own nominal size (D-044).
    transform: { x: 0.5, y: 0.5 },
    enterAnim: 'fade',
    exitAnim: 'fade',
  };
}

// ── Audio (§10) ─────────────────────────────────────────────────────────────

/**
 * Edits one clip, as it plays.
 *
 * A background loop that runs to the end of the video (`fitsVideo`, D-156)
 * has no length of its own until it is read; it is handed to `edit` with its
 * length filled in from the video as it is now, so a trim or a split measures
 * from what is on screen rather than from a length stored some edits ago.
 */
function editAudio(project: Project, id: string, edit: (clip: AudioClip) => AudioClip): Project {
  const index = project.audio.findIndex((c) => c.id === id);
  const stored = project.audio[index];
  if (!stored) return project;

  const current = fitClip(stored, totalDurationMs(project));
  const next = edit(current);
  if (next === current) return project;

  const audio = [...project.audio];
  audio[index] = next;
  return { ...project, audio, updatedAt: Date.now() };
}

/** `value` wrapped into `[0, size)`, negative values too. */
const wrapMs = (value: number, size: number): number =>
  size <= 0 ? 0 : ((Math.round(value) % size) + size) % size;

/** The same clip with a length of its own: it no longer follows the end of the video. */
function unfitted(clip: AudioClip): AudioClip {
  if (clip.fitsVideo === undefined) return clip;
  const { fitsVideo: _fits, ...rest } = clip;
  return rest;
}

export type AudioClipOptions = {
  readonly startMs?: number;
  /** How long the source is — or, with `loop`, how long the loop runs if `lengthMs` is not given. */
  readonly durationMs: number;
  /** Repeat this part of the source (D-156): a library loop's own loop points. */
  readonly loop?: { readonly startMs: number; readonly endMs: number };
  /** How long a loop runs on the timeline. */
  readonly lengthMs?: number;
  /** Run to the end of the video, however long it becomes. Loops only. */
  readonly fitsVideo?: boolean;
  readonly gainDb?: number;
  readonly fadeInMs?: number;
  readonly fadeOutMs?: number;
};

export function makeAudioClip(mediaId: string, options: AudioClipOptions): AudioClip {
  const startMs = Math.max(0, Math.round(options.startMs ?? 0));
  const gainDb = options.gainDb ?? 0;
  const fadeInMs = Math.max(0, Math.round(options.fadeInMs ?? 0));

  if (options.loop) {
    const trimStartMs = Math.max(0, Math.round(options.loop.startMs));
    const trimEndMs = Math.max(trimStartMs + 1, Math.round(options.loop.endMs));
    const lengthMs = clamp(Math.round(options.lengthMs ?? options.durationMs), MIN_CLIP_MS, MAX_LOOP_LENGTH_MS);
    return {
      id: newId('aud'),
      mediaId,
      startMs,
      trimStartMs,
      trimEndMs,
      gainDb,
      fadeInMs,
      fadeOutMs: Math.max(0, Math.round(options.fadeOutMs ?? Math.min(1_200, lengthMs / 4))),
      loop: true,
      lengthMs,
      ...(options.fitsVideo === true ? { fitsVideo: true } : {}),
    };
  }

  const duration = Math.max(0, Math.round(options.durationMs));
  return {
    id: newId('aud'),
    mediaId,
    startMs,
    trimStartMs: 0,
    trimEndMs: duration,
    gainDb,
    fadeInMs,
    // A short tail by default. Music that stops dead at the end of an ad is
    // the single most common way an otherwise finished piece sounds unfinished.
    fadeOutMs: Math.max(0, Math.round(options.fadeOutMs ?? Math.min(1_200, duration / 4))),
  };
}

/**
 * A voice-over take (D-240): the recording from where it started, at its own
 * level, with short fades so the first and last syllables do not click. It
 * never loops and never follows the video's length: it is exactly what was
 * said, where it was said.
 */
export const VOICE_FADE_IN_MS = 30;
export const VOICE_FADE_OUT_MS = 120;

export function makeVoiceClip(mediaId: string, options: { readonly startMs: number; readonly durationMs: number }): AudioClip {
  const duration = Math.max(MIN_CLIP_MS, Math.round(options.durationMs));
  return {
    id: newId('aud'),
    mediaId,
    startMs: Math.max(0, Math.round(options.startMs)),
    trimStartMs: 0,
    trimEndMs: duration,
    gainDb: 0,
    fadeInMs: VOICE_FADE_IN_MS,
    fadeOutMs: VOICE_FADE_OUT_MS,
    voice: true,
  };
}

/** Turns lowering the other sounds under one voice-over take on or off (D-240). */
export function setVoiceDuck(id: string, on: boolean): Action {
  return {
    label: on ? 'Lower music under voice' : 'Keep music level under voice',
    apply: (project) =>
      editAudio(project, id, (clip) => {
        if (clip.voice !== true) return clip;
        if (on) {
          if (clip.duck === undefined) return clip;
          const { duck: _duck, ...rest } = clip;
          return rest;
        }
        return clip.duck === false ? clip : { ...clip, duck: false };
      }),
  };
}

/**
 * Appends rather than replaces.
 *
 * §10's "one track for now" is about tracks, not clips — splitting a clip and
 * dropping a second passage onto the same row are both ordinary things to want,
 * and the mixdown has always summed whatever the array holds. The label says
 * what was added: music, or a sound from the library (D-156).
 */
export function addAudio(clip: AudioClip, label = 'Add music'): Action {
  return {
    label,
    apply: (project) => ({ ...project, audio: [...project.audio, clip], updatedAt: Date.now() }),
  };
}

/**
 * Swaps clips for one in a single undo step: choosing a different background
 * sound replaces the one already under the video — or every piece of it, if
 * it was split (D-156). The new clip takes the first one's place; it is added
 * if none of them is left.
 */
export function replaceAudio(ids: string | readonly string[], clip: AudioClip, label = 'Change sound'): Action {
  const replaced = new Set(typeof ids === 'string' ? [ids] : ids);
  return {
    label,
    apply: (project) => {
      const index = project.audio.findIndex((c) => replaced.has(c.id));
      const audio = project.audio.filter((c, i) => i === index || !replaced.has(c.id));
      const at = audio.findIndex((c) => replaced.has(c.id));
      if (at < 0) audio.push(clip);
      else audio[at] = clip;
      return { ...project, audio, updatedAt: Date.now() };
    },
  };
}

export function removeAudio(id: string, label = 'Remove music'): Action {
  return {
    label,
    apply: (project) => {
      const audio = project.audio.filter((c) => c.id !== id);
      return audio.length === project.audio.length
        ? project
        : { ...project, audio, updatedAt: Date.now() };
    },
  };
}

export function setAudioStart(id: string, startMs: number): Action {
  return {
    label: 'Move music',
    coalesceKey: `audioStart:${id}`,
    apply: (project) =>
      editAudio(project, id, (clip) => {
        const next = Math.max(0, Math.round(startMs));
        return clip.startMs === next ? clip : { ...clip, startMs: next };
      }),
  };
}

/**
 * Trimming, slipping and moving — one atomic action per gesture.
 *
 * The first version dragged the left edge by dispatching *two* actions, a trim
 * and a move, with different coalesce keys. Coalescing only merges a commit
 * with the one before it when the keys match, so alternating keys meant every
 * single pointermove pushed a fresh undo entry: one drag could push a hundred
 * and evict the user's real history off the end of MAX_HISTORY. Each gesture
 * is now one action carrying one key.
 *
 * A clip that loops (D-156) is trimmed differently: its length is its own, so
 * its edges move freely, up to MAX_LOOP_LENGTH_MS, rather than stopping where
 * the file does — and its phase moves with the left edge, so the sound under
 * the cursor stays where it is.
 */

/** Keeps a trim window inside the source and never shorter than this. */
const MIN_CLIP_MS = MIN_AUDIO_CLIP_MS;

function clampWindow(
  trimStartMs: number,
  trimEndMs: number,
  sourceMs: number,
): { trimStartMs: number; trimEndMs: number } {
  const limit = Math.max(MIN_CLIP_MS, sourceMs);
  const start = clamp(Math.round(trimStartMs), 0, limit - MIN_CLIP_MS);
  const end = clamp(Math.round(trimEndMs), start + MIN_CLIP_MS, limit);
  return { trimStartMs: start, trimEndMs: end };
}

/**
 * Drags the clip's left edge.
 *
 * Moves the trim window *and* the clip's position together, so the audio under
 * the cursor stays where it is — dragging the edge reveals or hides the
 * opening of the track rather than sliding the whole thing along the timeline.
 */
export function trimAudioStart(id: string, deltaMs: number, sourceMs: number): Action {
  return {
    label: 'Trim music',
    coalesceKey: `audioEdge:${id}`,
    apply: (project) =>
      editAudio(project, id, (clip) => {
        if (isLooping(clip)) {
          const length = clipDurationMs(clip);
          const applied = clamp(Math.round(deltaMs), Math.max(-clip.startMs, length - MAX_LOOP_LENGTH_MS), length - MIN_CLIP_MS);
          if (applied === 0) return clip;
          // A loop that runs to the end of the video still does: only its start moves.
          return {
            ...clip,
            startMs: clip.startMs + applied,
            lengthMs: length - applied,
            loopPhaseMs: wrapMs(loopPhaseOf(clip) + applied, loopWindowMs(clip)),
          };
        }

        const window = clampWindow(clip.trimStartMs + deltaMs, clip.trimEndMs, sourceMs);
        // Whatever the clamp actually allowed, not what was asked for.
        const applied = window.trimStartMs - clip.trimStartMs;
        const startMs = Math.max(0, clip.startMs + applied);

        /*
         * Both edges are written, not just the one being dragged. The clamp
         * pushes the far edge along when the near one would otherwise pass it,
         * and writing only trimStartMs left an inverted window — trimStart
         * beyond trimEnd — whose duration computes to zero, so the clip
         * silently disappeared instead of stopping at its minimum length.
         */
        return window.trimStartMs === clip.trimStartMs
          && window.trimEndMs === clip.trimEndMs
          && startMs === clip.startMs
          ? clip
          : { ...clip, trimStartMs: window.trimStartMs, trimEndMs: window.trimEndMs, startMs };
      }),
  };
}

export function trimAudioEnd(id: string, deltaMs: number, sourceMs: number): Action {
  return {
    label: 'Trim music',
    coalesceKey: `audioEdge:${id}`,
    apply: (project) =>
      editAudio(project, id, (clip) => {
        if (isLooping(clip)) {
          // Past the end of the file, round again: that is what a loop is for.
          const length = clipDurationMs(clip);
          const next = clamp(Math.round(length + deltaMs), MIN_CLIP_MS, MAX_LOOP_LENGTH_MS);
          return next === length ? clip : { ...unfitted(clip), lengthMs: next };
        }

        const window = clampWindow(clip.trimStartMs, clip.trimEndMs + deltaMs, sourceMs);
        // Symmetrically: the clamp may move the start, and dropping that would
        // invert the window from the other direction.
        return window.trimEndMs === clip.trimEndMs && window.trimStartMs === clip.trimStartMs
          ? clip
          : { ...clip, ...window };
      }),
  };
}

/**
 * Slips the clip: changes *which part* of the track plays without moving it.
 *
 * The gesture that was missing. Trimming can only shorten from the ends, so
 * with trim alone the only way to reach a chorus ninety seconds in is to cut
 * away the ninety seconds before it — which also moves the clip. Slipping
 * holds the clip's position and length still and slides the source underneath.
 * A loop slides round its own section instead, so it never runs out.
 */
export function slipAudio(id: string, deltaMs: number, sourceMs: number): Action {
  return {
    label: 'Slip music',
    coalesceKey: `audioSlip:${id}`,
    apply: (project) =>
      editAudio(project, id, (clip) => {
        if (isLooping(clip)) {
          const phase = wrapMs(loopPhaseOf(clip) + deltaMs, loopWindowMs(clip));
          return phase === loopPhaseOf(clip) ? clip : { ...clip, loopPhaseMs: phase };
        }

        const length = clip.trimEndMs - clip.trimStartMs;
        const limit = Math.max(MIN_CLIP_MS, sourceMs);

        // The window keeps its length, so the clip's duration never changes —
        // it just stops at the ends of the source.
        const start = clamp(Math.round(clip.trimStartMs + deltaMs), 0, Math.max(0, limit - length));
        return start === clip.trimStartMs
          ? clip
          : { ...clip, trimStartMs: start, trimEndMs: start + length };
      }),
  };
}

/**
 * Makes the clip cover the video exactly, from its start.
 *
 * The one-click answer to the common case: a track far longer than the piece,
 * which otherwise needs a drag with the far edge somewhere off in the overhang.
 * A track *shorter* than the video used to stop early and leave the rest
 * silent; it now loops its section to fill the video, and keeps filling it as
 * scenes come and go (D-156).
 */
export function fitAudioToProject(id: string, projectMs: number, sourceMs: number): Action {
  return {
    label: 'Fit music to video',
    apply: (project) =>
      editAudio(project, id, (clip) => {
        const wanted = Math.max(MIN_CLIP_MS, Math.round(projectMs));
        if (isLooping(clip)) return { ...clip, startMs: 0, lengthMs: wanted, fitsVideo: true };

        const available = Math.max(MIN_CLIP_MS, sourceMs);
        if (available < wanted) {
          return { ...clip, startMs: 0, loop: true, lengthMs: wanted, loopPhaseMs: 0, fitsVideo: true };
        }

        // Prefer keeping the chosen section's start; pull it back only if the
        // source runs out before the video does.
        const start = clamp(clip.trimStartMs, 0, available - wanted);
        return { ...clip, startMs: 0, trimStartMs: start, trimEndMs: start + wanted };
      }),
  };
}

/**
 * Sets *where in the track* the clip starts, absolutely.
 *
 * The control `slipAudio` cannot replace. Slipping is relative and driven by a
 * drag, and a drag maps pixels against the lane — so on a fifteen-second lane
 * the entire width is fifteen seconds of slip, and reaching 1:30 in a
 * three-minute track would take six full drags. Absolute addressing is the
 * only way to say "start at 1:30" and mean it.
 *
 * Length is preserved, so this moves the window rather than resizing it. On a
 * loop the window is the section that repeats.
 */
export function setAudioSection(id: string, sourceStartMs: number, sourceMs: number): Action {
  return {
    label: 'Change music section',
    coalesceKey: `audioSection:${id}`,
    apply: (project) =>
      editAudio(project, id, (clip) => {
        const length = clip.trimEndMs - clip.trimStartMs;
        const limit = Math.max(MIN_CLIP_MS, sourceMs);
        const start = clamp(Math.round(sourceStartMs), 0, Math.max(0, limit - length));
        return start === clip.trimStartMs
          ? clip
          : { ...clip, trimStartMs: start, trimEndMs: start + length };
      }),
  };
}

/** Sets how much of the track is used — on a loop, how long the repeating section is. */
export function setAudioLength(id: string, lengthMs: number, sourceMs: number): Action {
  return {
    label: 'Change music length',
    coalesceKey: `audioLength:${id}`,
    apply: (project) =>
      editAudio(project, id, (clip) => {
        const limit = Math.max(MIN_CLIP_MS, sourceMs);
        const available = limit - clip.trimStartMs;
        const length = clamp(Math.round(lengthMs), MIN_CLIP_MS, Math.max(MIN_CLIP_MS, available));
        const trimEndMs = clip.trimStartMs + length;
        return trimEndMs === clip.trimEndMs ? clip : { ...clip, trimEndMs };
      }),
  };
}

/**
 * How long a loop runs on the timeline (D-156), from the panel's slider. A
 * length chosen by hand no longer follows the end of the video.
 */
export function setAudioClipLength(id: string, lengthMs: number): Action {
  return {
    label: 'Change loop length',
    coalesceKey: `audioClipLength:${id}`,
    apply: (project) =>
      editAudio(project, id, (clip) => {
        if (!isLooping(clip)) return clip;
        const next = clamp(Math.round(lengthMs), MIN_CLIP_MS, MAX_LOOP_LENGTH_MS);
        return next === clipDurationMs(clip) && clip.fitsVideo !== true
          ? clip
          : { ...unfitted(clip), lengthMs: next };
      }),
  };
}

/**
 * Turns looping on or off (D-156).
 *
 * On, the clip keeps its length and sound, and can now be dragged longer than
 * its section. Off, it plays its section once from where it was in the loop,
 * so the opening is unchanged — and stops where the file does.
 */
export function setAudioLoop(id: string, on: boolean, sourceMs: number): Action {
  return {
    label: on ? 'Loop music' : 'Stop looping',
    apply: (project) =>
      editAudio(project, id, (clip) => {
        if (on) return clip.loop === true ? clip : { ...clip, loop: true, lengthMs: clipDurationMs(clip) };
        if (clip.loop !== true) return clip;

        const { loop: _loop, lengthMs: _length, loopPhaseMs: _phase, fitsVideo: _fits, ...once } = clip;
        const limit = Math.max(MIN_CLIP_MS, sourceMs);
        const start = clamp(clip.trimStartMs + loopPhaseOf(clip), 0, limit - MIN_CLIP_MS);
        const end = clamp(start + clipDurationMs(clip), start + MIN_CLIP_MS, limit);
        return { ...once, trimStartMs: start, trimEndMs: end };
      }),
  };
}

/**
 * Splits a clip in two at a point on the project timeline.
 *
 * What "cut a section out of the music" actually needs: split twice and delete
 * the middle. §10 says "one track for now" — one *track*, not one clip, and
 * `project.audio` has always been an array. The renderer and the mixdown both
 * iterate it already, so this costs the model nothing.
 *
 * Refuses rather than producing a sliver: either side shorter than the minimum
 * would be a clip too small to grab, which is how a split becomes a way to
 * lose audio. A loop splits into two loops that carry on exactly where the
 * one was: the right half starts its section where the cut fell.
 */
export function splitAudio(id: string, atMs: number): Action {
  return {
    label: 'Split music',
    apply: (project) => {
      const index = project.audio.findIndex((c) => c.id === id);
      const stored = project.audio[index];
      if (!stored) return project;
      const clip = fitClip(stored, totalDurationMs(project));

      const offset = Math.round(atMs) - clip.startMs;
      const length = clipDurationMs(clip);
      if (offset < MIN_CLIP_MS || length - offset < MIN_CLIP_MS) return project;

      // Fades belong to the outer edges: the left keeps its fade in, the right
      // its fade out, and the new inner edges are butt joins.
      let left: AudioClip;
      let right: AudioClip;
      if (isLooping(clip)) {
        left = { ...unfitted(clip), lengthMs: offset, fadeOutMs: 0 };
        // The right half still reaches the end of the video if the whole did.
        right = {
          ...clip,
          id: newId('aud'),
          startMs: clip.startMs + offset,
          lengthMs: length - offset,
          loopPhaseMs: wrapMs(loopPhaseOf(clip) + offset, loopWindowMs(clip)),
          fadeInMs: 0,
        };
      } else {
        const cut = clip.trimStartMs + offset;
        left = { ...clip, trimEndMs: cut, fadeOutMs: 0 };
        right = { ...clip, id: newId('aud'), startMs: clip.startMs + offset, trimStartMs: cut, fadeInMs: 0 };
      }

      const audio = [...project.audio];
      audio.splice(index, 1, left, right);
      return { ...project, audio, updatedAt: Date.now() };
    },
  };
}

/** "Use all": the whole file — on a loop, the whole file repeating, from its start. */
export function resetAudioTrim(id: string, sourceMs: number): Action {
  return {
    label: 'Reset music trim',
    apply: (project) =>
      editAudio(project, id, (clip) => {
        const { loopPhaseMs: _phase, ...rest } = clip;
        return { ...rest, trimStartMs: 0, trimEndMs: Math.max(MIN_CLIP_MS, Math.round(sourceMs)) };
      }),
  };
}

export function setAudioGain(id: string, gainDb: number): Action {
  return {
    label: 'Change volume',
    coalesceKey: `audioGain:${id}`,
    apply: (project) =>
      editAudio(project, id, (clip) => {
        // −60dB is the silence floor dbToGain uses; +12 is as loud as anything
        // here should be able to make itself.
        const next = clamp(gainDb, -60, 12);
        return clip.gainDb === next ? clip : { ...clip, gainDb: next };
      }),
  };
}

export function setAudioFades(id: string, fades: { fadeInMs?: number; fadeOutMs?: number }): Action {
  return {
    label: 'Change fades',
    coalesceKey: `audioFades:${id}`,
    apply: (project) =>
      editAudio(project, id, (clip) => {
        // Not clamped against the clip length here: `resolvedFades` scales
        // overlapping fades at playback, so a long fade on a short clip stays
        // a long fade if the clip is later lengthened.
        const fadeInMs = Math.max(0, Math.round(fades.fadeInMs ?? clip.fadeInMs));
        const fadeOutMs = Math.max(0, Math.round(fades.fadeOutMs ?? clip.fadeOutMs));
        return clip.fadeInMs === fadeInMs && clip.fadeOutMs === fadeOutMs
          ? clip
          : { ...clip, fadeInMs, fadeOutMs };
      }),
  };
}

// ── Effects (D-100) ─────────────────────────────────────────────────────────

/** What can change about a placed effect once it exists. */
export type EffectPatch = {
  readonly startMs?: number;
  readonly endMs?: number;
  readonly intensity?: number;
  /** Merged into the effect's settings, key by key. */
  readonly params?: EffectParams;
};

export function makeEffectClip(
  effectId: string,
  window: { startMs: number; endMs: number },
  intensity: number,
  params: EffectParams = {},
): EffectClip {
  const startMs = Math.max(0, Math.round(window.startMs));
  return {
    id: newId('fx'),
    effectId,
    startMs,
    endMs: Math.max(startMs + MIN_EFFECT_MS, Math.round(window.endMs)),
    intensity: clamp(intensity, 0, 1),
    params,
  };
}

export function makeElementEffect(
  effectId: string,
  phase: ElementPhase,
  durationMs: number,
  intensity: number,
  params: EffectParams = {},
): ElementEffect {
  return {
    id: newId('efx'),
    effectId,
    phase,
    durationMs: Math.max(50, Math.round(durationMs)),
    intensity: clamp(intensity, 0, 1),
    params,
  };
}

const MIN_EFFECT_MS = 100;

function patchClip(clip: EffectClip, patch: EffectPatch): EffectClip {
  const startMs = Math.max(0, Math.round(patch.startMs ?? clip.startMs));
  const endMs = Math.max(startMs + MIN_EFFECT_MS, Math.round(patch.endMs ?? clip.endMs));
  return {
    ...clip,
    startMs,
    endMs,
    intensity: clamp(patch.intensity ?? clip.intensity, 0, 1),
    params: patch.params ? { ...clip.params, ...patch.params } : clip.params,
  };
}

function editClips(
  list: readonly EffectClip[] | undefined,
  id: string,
  edit: (clip: EffectClip) => EffectClip | null,
): readonly EffectClip[] | undefined {
  if (!list) return list;
  let changed = false;
  const next: EffectClip[] = [];
  for (const clip of list) {
    if (clip.id !== id) { next.push(clip); continue; }
    const edited = edit(clip);
    changed = true;
    if (edited) next.push(edited);
  }
  return changed ? next : list;
}

// Scene effects: over the whole of one scene, in its own time.

export function addSceneEffect(clip: EffectClip): Action {
  return {
    label: 'Add effect',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({ ...inputs, effects: [...(inputs.effects ?? []), clip] })),
  };
}

/**
 * A scene effect, wherever it is.
 *
 * Effect ids are unique across the project, so an edit finds its effect by id
 * rather than by the selected scene — the FX lane shows every scene's effects
 * at once, and dragging one in scene 3 must not need scene 3 selected first.
 */
function editSceneEffectById(project: Project, id: string, edit: (clip: EffectClip) => EffectClip | null): Project {
  const index = project.scenes.findIndex((scene) => scene.inputs.effects?.some((clip) => clip.id === id) === true);
  if (index < 0) return project;
  return editSceneAt(project, index, (scene) => {
    const effects = editClips(scene.inputs.effects, id, edit);
    return effects === scene.inputs.effects || !effects ? scene : { ...scene, inputs: { ...scene.inputs, effects } };
  });
}

export function updateSceneEffect(id: string, patch: EffectPatch): Action {
  return {
    label: 'Change effect',
    coalesceKey: `sceneFx:${id}:${Object.keys(patch).sort().join(',')}`,
    apply: (project) => editSceneEffectById(project, id, (clip) => patchClip(clip, patch)),
  };
}

/** A whole drag of a scene effect on the lane, as one undo step. Times are the scene's. */
export function moveSceneEffect(id: string, startMs: number, endMs: number): Action {
  return { ...updateSceneEffect(id, { startMs, endMs }), label: 'Move effect', coalesceKey: `sceneFxDrag:${id}` };
}

export function removeSceneEffect(id: string): Action {
  return {
    label: 'Remove effect',
    apply: (project) => editSceneEffectById(project, id, () => null),
  };
}

export function duplicateSceneEffect(id: string): Action {
  return {
    label: 'Duplicate effect',
    apply: (project) => {
      const index = project.scenes.findIndex((scene) => scene.inputs.effects?.some((clip) => clip.id === id) === true);
      const scene = project.scenes[index];
      const source = scene?.inputs.effects?.find((clip) => clip.id === id);
      if (!scene || !source) return project;
      const length = sceneLengthMs(scene);
      const span = source.endMs - source.startMs;
      // Straight after it, if there is room in the scene; otherwise on top of it.
      const startMs = source.endMs + span <= length ? source.endMs : source.startMs;
      const copy: EffectClip = { ...source, id: newId('fx'), startMs, endMs: startMs + span };
      return editSceneAt(project, index, (s) => ({ ...s, inputs: { ...s.inputs, effects: [...(s.inputs.effects ?? []), copy] } }));
    },
  };
}

/**
 * A scene's effect, taken off the scene and put on the timeline at the same
 * moment — so it can run across the cut into the next scene.
 */
export function sceneEffectToTimeline(id: string): Action {
  return {
    label: 'Move effect to the timeline',
    apply: (project) => {
      const spans = sceneSpans(project.scenes);
      const span = spans.find((sp) => sp.scene.inputs.effects?.some((clip) => clip.id === id) === true);
      const clip = span?.scene.inputs.effects?.find((c) => c.id === id);
      if (!span || !clip) return project;
      const length = span.endMs - span.startMs;
      const moved: EffectClip = {
        ...clip,
        startMs: span.startMs + clip.startMs,
        endMs: span.startMs + Math.min(clip.endMs, length),
      };
      const without = editSceneEffectById(project, id, () => null);
      return { ...without, effects: [...(without.effects ?? []), moved], updatedAt: Date.now() };
    },
  };
}

/** A timeline effect, attached to the scene it starts in, so it moves with that scene. */
export function timelineEffectToScene(id: string): Action {
  return {
    label: 'Attach effect to its scene',
    apply: (project) => {
      const clip = project.effects?.find((c) => c.id === id);
      if (!clip) return project;
      const spans = sceneSpans(project.scenes);
      const span = [...spans].reverse().find((sp) => clip.startMs >= sp.startMs) ?? spans[0];
      if (!span) return project;
      const length = span.endMs - span.startMs;
      const startMs = Math.max(0, Math.min(clip.startMs - span.startMs, length - MIN_EFFECT_MS));
      const endMs = Math.max(startMs + MIN_EFFECT_MS, Math.min(clip.endMs - span.startMs, length));
      const attached: EffectClip = { ...clip, startMs, endMs };
      const effects = (project.effects ?? []).filter((c) => c.id !== id);
      const withScene = editSceneAt({ ...project, effects }, span.index, (scene) => ({
        ...scene,
        inputs: { ...scene.inputs, effects: [...(scene.inputs.effects ?? []), attached] },
      }));
      return { ...withScene, updatedAt: Date.now() };
    },
  };
}

/**
 * The selected scene's effects on every scene of the ad.
 *
 * An effect that covered the whole of its scene covers the whole of each
 * scene it is copied to; one placed at a moment keeps its offset, trimmed to
 * fit. Each copy gets its own id — and so its own snowflakes.
 */
export function copySceneEffectsToAll(): Action {
  return {
    label: 'Use effects on every scene',
    apply: (project, scope) => {
      const source = project.scenes[scope.sceneIndex];
      const effects = source?.inputs.effects ?? [];
      if (!source || effects.length === 0) return project;
      const scenes = project.scenes.map((scene, i) => {
        if (i === scope.sceneIndex) return scene;
        const length = sceneLengthMs(scene);
        const copies = effects.map((clip) => {
          const whole = clip.startMs <= 0 && clip.endMs >= sceneLengthMs(source);
          const startMs = whole ? 0 : Math.min(clip.startMs, Math.max(0, length - MIN_EFFECT_MS));
          const endMs = whole ? length : Math.min(clip.endMs, length);
          return { ...clip, id: newId('fx'), startMs, endMs: Math.max(startMs + MIN_EFFECT_MS, endMs) };
        });
        return { ...scene, inputs: { ...scene.inputs, effects: copies } };
      });
      return { ...project, scenes, updatedAt: Date.now() };
    },
  };
}

// Timeline effects: over everything, at a moment in the project (Corporate Ads).

export function addTimelineEffect(clip: EffectClip): Action {
  return {
    label: 'Add effect',
    apply: (project) => ({ ...project, effects: [...(project.effects ?? []), clip], updatedAt: Date.now() }),
  };
}

export function updateTimelineEffect(id: string, patch: EffectPatch): Action {
  return {
    label: 'Change effect',
    coalesceKey: `timelineFx:${id}:${Object.keys(patch).sort().join(',')}`,
    apply: (project) => {
      const effects = editClips(project.effects, id, (clip) => patchClip(clip, patch));
      return effects === project.effects || !effects ? project : { ...project, effects, updatedAt: Date.now() };
    },
  };
}

/** A whole drag of an effect clip, as one undo step. */
export function moveTimelineEffect(id: string, startMs: number, endMs: number): Action {
  return { ...updateTimelineEffect(id, { startMs, endMs }), label: 'Move effect', coalesceKey: `timelineFxDrag:${id}` };
}

export function removeTimelineEffect(id: string): Action {
  return {
    label: 'Delete effect',
    apply: (project) => {
      const effects = editClips(project.effects, id, () => null);
      return effects === project.effects || !effects ? project : { ...project, effects, updatedAt: Date.now() };
    },
  };
}

export function duplicateTimelineEffect(id: string): Action {
  return {
    label: 'Duplicate effect',
    apply: (project) => {
      const source = project.effects?.find((clip) => clip.id === id);
      if (!source) return project;
      const length = source.endMs - source.startMs;
      const copy: EffectClip = { ...source, id: newId('fx'), startMs: source.endMs, endMs: source.endMs + length };
      return { ...project, effects: [...(project.effects ?? []), copy], updatedAt: Date.now() };
    },
  };
}

// Element effects: on one element of a scene, or on an overlay.

/** Which element an effect is on. */
export type ElementTarget =
  | { readonly kind: 'slot'; readonly key: SlotKey }
  | { readonly kind: 'logo' }
  | { readonly kind: 'overlay'; readonly id: string };

export function targetKey(target: ElementTarget): string {
  return target.kind === 'slot' ? target.key : target.kind === 'logo' ? LOGO_KEY : `overlay:${target.id}`;
}

function editElementEffects(
  project: Project,
  scope: ActionScope,
  target: ElementTarget,
  edit: (list: readonly ElementEffect[]) => readonly ElementEffect[],
): Project {
  if (target.kind === 'overlay') {
    return editOverlay(project, target.id, (overlay) => {
      const current = overlay.effects ?? [];
      const next = edit(current);
      return next === current ? overlay : { ...overlay, effects: next };
    });
  }
  const key = target.kind === 'logo' ? LOGO_KEY : target.key;
  return editInputs(project, scope, (inputs) => {
    const current = inputs.elementEffects?.[key] ?? [];
    const next = edit(current);
    if (next === current) return inputs;
    const { [key]: _old, ...others } = inputs.elementEffects ?? {};
    return { ...inputs, elementEffects: next.length > 0 ? { ...others, [key]: next } : others };
  });
}

export function addElementEffect(target: ElementTarget, effect: ElementEffect): Action {
  return {
    label: 'Add effect',
    apply: (project, scope) => editElementEffects(project, scope, target, (list) => [...list, effect]),
  };
}

export function updateElementEffect(
  target: ElementTarget,
  id: string,
  patch: { readonly phase?: ElementPhase; readonly durationMs?: number; readonly intensity?: number; readonly params?: EffectParams },
): Action {
  return {
    label: 'Change effect',
    coalesceKey: `elementFx:${id}:${Object.keys(patch).sort().join(',')}`,
    apply: (project, scope) =>
      editElementEffects(project, scope, target, (list) => {
        const index = list.findIndex((effect) => effect.id === id);
        const effect = list[index];
        if (!effect) return list;
        const next = [...list];
        next[index] = {
          ...effect,
          phase: patch.phase ?? effect.phase,
          durationMs: Math.max(50, Math.round(patch.durationMs ?? effect.durationMs)),
          intensity: clamp(patch.intensity ?? effect.intensity, 0, 1),
          params: patch.params ? { ...effect.params, ...patch.params } : effect.params,
        };
        return next;
      }),
  };
}

export function removeElementEffect(target: ElementTarget, id: string): Action {
  return {
    label: 'Remove effect',
    apply: (project, scope) =>
      editElementEffects(project, scope, target, (list) => {
        const next = list.filter((effect) => effect.id !== id);
        return next.length === list.length ? list : next;
      }),
  };
}

// ── Motion properties (D-102) ───────────────────────────────────────────────

function tuned(current: MotionTuning | undefined, patch: Partial<MotionTuning>): MotionTuning {
  return {
    strength: clamp(patch.strength ?? current?.strength ?? 1, 0, 2.5),
    feel: patch.feel ?? current?.feel ?? 'template',
  };
}

/** How the whole scene's animation plays: further or calmer, and with what feel. */
export function setSceneMotion(patch: Partial<MotionTuning> | null): Action {
  return {
    label: patch === null ? 'Reset motion' : 'Change motion',
    ...(patch === null ? {} : { coalesceKey: `sceneMotion:${Object.keys(patch).sort().join(',')}` }),
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        if (patch === null) {
          if (!inputs.motion) return inputs;
          const { motion: _reset, ...rest } = inputs;
          return rest;
        }
        return { ...inputs, motion: tuned(inputs.motion, patch) };
      }),
  };
}

/** …and one element's, over the scene's. `null` hands it back to the scene. */
export function setSlotMotion(key: SlotKey, patch: Partial<MotionTuning> | null): Action {
  return {
    label: patch === null ? 'Reset element motion' : 'Change element motion',
    ...(patch === null ? {} : { coalesceKey: `slotMotion:${key}:${Object.keys(patch).sort().join(',')}` }),
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => {
        const { [key]: current, ...others } = inputs.slotMotion ?? {};
        if (patch === null) {
          if (!current) return inputs;
          return { ...inputs, slotMotion: others };
        }
        return { ...inputs, slotMotion: { ...others, [key]: tuned(current ?? inputs.motion, patch) } };
      }),
  };
}

// ── The lockup (D-101) ─────────────────────────────────────────────────────

export function setLockupPosition(lockupPosition: LockupPosition): Action {
  return {
    label: 'Move lockup',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({ ...inputs, logo: { ...inputs.logo, lockupPosition } })),
  };
}

export function setLockupSize(lockupSizePct: number): Action {
  return {
    label: 'Resize lockup',
    coalesceKey: 'lockupSize',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({
        ...inputs,
        logo: { ...inputs.logo, lockupSizePct: clamp(Math.round(lockupSizePct), 10, 80) },
      })),
  };
}

export function setLockupColor(lockupColor: string): Action {
  return {
    label: 'Change lockup colour',
    coalesceKey: 'lockupColor',
    apply: (project, scope) =>
      editInputs(project, scope, (inputs) => ({ ...inputs, logo: { ...inputs.logo, lockupColor } })),
  };
}

/**
 * The selected scene's logo — settings and effects — on every scene.
 *
 * A brand mark is one decision for a whole ad, and an ad of eight scenes
 * should not need it made eight times.
 */
export function applyLogoToAllScenes(): Action {
  return {
    label: 'Use logo on every scene',
    apply: (project, scope) => {
      const source = project.scenes[scope.sceneIndex];
      if (!source) return project;
      const effects = source.inputs.elementEffects?.[LOGO_KEY];
      const scenes = project.scenes.map((scene, i) => {
        if (i === scope.sceneIndex) return scene;
        const { [LOGO_KEY]: _old, ...others } = scene.inputs.elementEffects ?? {};
        return {
          ...scene,
          inputs: {
            ...scene.inputs,
            logo: source.inputs.logo,
            elementEffects: effects ? { ...others, [LOGO_KEY]: effects.map((e) => ({ ...e, id: newId('efx') })) } : others,
          },
        };
      });
      return { ...project, scenes, updatedAt: Date.now() };
    },
  };
}
