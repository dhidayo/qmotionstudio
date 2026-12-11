import type { Action } from '@/document/actions';
import type { FontId, Project, Scene, SceneInputs, TextStyle } from '@/document/types';
import type { SceneTemplate } from '@/templates/schema';
import { kitBrand, kitPalette, type BrandKit } from './kit';

/**
 * A brand kit put on a design (D-196).
 *
 * Only what a template hands to the person changes, so nothing a template
 * lays out can break:
 *
 *   colours  the scene's five palette roles. The background treatment, grain,
 *            vignette and corner radius are the design's and stay; colours
 *            are drawn after the build, so they never move anything.
 *   fonts    each text slot the template declares in its headline face takes
 *            the kit's heading font, each in its body face the kit's body
 *            font. Nothing else in the style is touched — size, weight,
 *            tracking, wrap width — and the template measures the words in
 *            the new face when it builds, as it does for a font chosen in
 *            Text, so its own fitting decides where they go.
 *   logo     the kit's logo, where the template places one. The handle goes
 *            beside it as the logo's lockup.
 *
 * A text slot whose template font is anything else (a mono counter, a
 * display face of the design's own) keeps it.
 */

/** The template font a slot is drawn in before anyone changes it. */
function templateFont(slot: SceneTemplate['textSlots'][number]): FontId {
  return slot.defaultStyle.fontId ?? 'body';
}

/** The font the kit gives a slot drawn in `font`, or null where the kit leaves it. */
export function kitFontFor(font: FontId, kit: Pick<BrandKit, 'fontHeadline' | 'fontBody'>): FontId | null {
  if (font === 'headline') return kit.fontHeadline;
  if (font === 'body') return kit.fontBody;
  return null;
}

function brandedTexts(inputs: SceneInputs, kit: BrandKit, template: SceneTemplate): SceneInputs['styleOverrides'] {
  const texts: Record<string, Partial<TextStyle>> = { ...inputs.styleOverrides.texts };
  for (const slot of template.textSlots) {
    const base = templateFont(slot);
    const font = kitFontFor(base, kit);
    if (font === null) continue;
    const own = texts[slot.id];
    // The template's own face with nothing changed: left as it is, so the project stays as plain as it was.
    if (font === base && own?.fontId === undefined) continue;
    texts[slot.id] = { ...own, fontId: font };
  }
  return { ...inputs.styleOverrides, texts };
}

/** One scene in the kit. `template` is the scene's design, or null when it is not known. */
export function brandScene(scene: Scene, kit: BrandKit, template: SceneTemplate | null): Scene {
  const look = { ...scene.inputs.look, palette: kitPalette(kit) };
  const kitLogo = kit.logo?.mediaId ? kit.logo : null;
  const placesLogo = template !== null && template.supportsLogo;
  const handle = kit.handle.trim();
  return {
    ...scene,
    inputs: {
      ...scene.inputs,
      look,
      ...(template === null ? {} : { styleOverrides: brandedTexts(scene.inputs, kit, template) }),
      ...(kitLogo !== null && placesLogo
        ? { logo: handle.length > 0 ? { ...kitLogo, lockup: true, lockupText: handle } : kitLogo }
        : {}),
    },
  };
}

/**
 * The kit on a project's scenes — every scene, or those in `only` — and on
 * the project's own brand record.
 */
export function applyKitToProject(
  project: Project,
  kit: BrandKit,
  templateOf: (id: string) => SceneTemplate | null,
  only?: readonly number[],
): Project {
  return {
    ...project,
    brand: kitBrand(kit),
    scenes: project.scenes.map((scene, index) =>
      only === undefined || only.includes(index) ? brandScene(scene, kit, templateOf(scene.templateId)) : scene),
    updatedAt: Date.now(),
  };
}

/** Apply a kit to the whole design, every scene of a video, as one undo step. */
export function applyBrandKit(kit: BrandKit, templates: ReadonlyMap<string, SceneTemplate>): Action {
  return {
    label: 'Apply brand kit',
    apply: (project) => applyKitToProject(project, kit, (id) => templates.get(id) ?? null),
  };
}

/**
 * A design picked from the library, arriving in the kit (D-196: "start new
 * designs with the kit"): the pick, then the kit on the scenes it changed,
 * in the same undo step.
 */
export function withKit(action: Action, kit: BrandKit, templates: ReadonlyMap<string, SceneTemplate>, wholeProject: boolean): Action {
  return {
    label: action.label,
    apply: (project, scope) => {
      const picked = action.apply(project, scope);
      return applyKitToProject(picked, kit, (id) => templates.get(id) ?? null, wholeProject ? undefined : [scope.sceneIndex]);
    },
  };
}

/** The scene designs a project uses, loaded, by id; any that will not load are left out. */
export async function loadKitTemplates(
  project: { readonly scenes: readonly { readonly templateId: string }[] },
  load: (id: string) => Promise<SceneTemplate>,
): Promise<Map<string, SceneTemplate>> {
  const ids = [...new Set(project.scenes.map((scene) => scene.templateId))];
  const loaded = await Promise.all(ids.map(async (id) => {
    try {
      return [id, await load(id)] as const;
    } catch {
      return null;
    }
  }));
  return new Map(loaded.filter((entry): entry is readonly [string, SceneTemplate] => entry !== null));
}
