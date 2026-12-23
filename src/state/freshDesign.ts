import type { Aspect } from '@/core/types';
import type { Project } from '@/document/types';
import { createProject } from '@/document/defaults';
import { markUntouched } from '@/document/untouched';
import { getTier } from '@/entitlements';
import type { Tier } from '@/entitlements/plan';
import { templatesForMode, type TemplateSummary } from '@/templates/manifest';
import { purposeOf } from '@/templates/purpose';
import { WORKSPACES, type WorkspaceId } from '@/templates/workspaces';
import { emptyVideo, starterProject } from './starter';
import { prepareTemplateChange } from './templateChange';
import { readWorkspace } from './workspace';

/**
 * What a new design opens on (D-234).
 *
 * "I need the Video tab to be the default one that gets landed on … on the
 * default template that opens, as long as it is a new design, can you
 * randomly select a new template so users see different options every time
 * they open the app or new designs. That will help with template discovery."
 *
 * Every new start — New image, New video, the first visit, Home's tiles —
 * opens on a design picked at random from those this person can use: free
 * ones, or every one on Pro; ones that fit the frame; and the purposes their
 * "Set up for" puts first (D-149), so a shop is not shown a wedding. The last
 * few picks are skipped while there are others, so two new designs in a row
 * differ. Remembered for this visit only: a list of picks is not worth a new
 * entry in the cookie policy's table.
 *
 * The design arrives exactly as picking it in the library gives it, brand kit
 * included (D-196), and is marked untouched (src/document/untouched.ts), so it
 * is not saved until the person changes something.
 */

export type NewMode = 'showcase' | 'motionAd';

/** How many recent picks are skipped while there are others to show. */
const RECENT_MAX = 6;
const recent: string[] = [];

/** The designs a new start may open on, for this mode, frame, plan and purpose. */
export function openerChoices(
  mode: NewMode,
  aspect: Aspect,
  tier: Tier,
  workspace: WorkspaceId,
  manifest: readonly TemplateSummary[] = templatesForMode(mode),
): readonly TemplateSummary[] {
  const usable = manifest.filter((t) => (tier === 'pro' || t.tier === 'free') && t.supportedAspects.includes(aspect));
  const order: readonly string[] = mode === 'motionAd' ? WORKSPACES[workspace].videoOrder : WORKSPACES[workspace].designOrder;
  // The first half of this person's purposes; everything when that leaves nothing.
  const first = new Set(order.slice(0, Math.ceil(order.length / 2)));
  const fitting = usable.filter((t) => first.has(purposeOf(t)));
  return fitting.length > 0 ? fitting : usable;
}

/** One of the choices, at random, skipping recent picks while others remain. */
export function pickOpener(
  choices: readonly TemplateSummary[],
  skip: readonly string[],
  random: () => number = Math.random,
): TemplateSummary | null {
  const fresh = choices.filter((t) => !skip.includes(t.id));
  const pool = fresh.length > 0 ? fresh : choices;
  if (pool.length === 0) return null;
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] ?? null;
}

function remember(id: string): void {
  recent.push(id);
  while (recent.length > RECENT_MAX) recent.shift();
}

/**
 * A new design in this mode and frame, on a design picked at random, marked
 * untouched. Never throws: a design that will not load leaves the plain start.
 */
/** The browser key that asks for plain openers; see `plainOpeners`. */
export const PLAIN_OPENERS_KEY = 'ms.opener';

/**
 * Plain openers, as before D-234, for the browser tests: on the development
 * server only, when this browser keeps `ms.opener` = `plain`, a first visit
 * opens the workspace's own starter and a new design opens without a template
 * picked at random, so a test sees the same design every time. A build never
 * reads the key.
 */
export function plainOpeners(): boolean {
  if (!import.meta.env.DEV) return false;
  try { return localStorage.getItem(PLAIN_OPENERS_KEY) === 'plain'; } catch { return false; }
}

export async function freshDesign(mode: NewMode, aspect: Aspect): Promise<Project> {
  if (plainOpeners()) {
    const plain = mode === 'motionAd' ? emptyVideo(aspect) : starterProject(readWorkspace(), { aspect });
    markUntouched(plain);
    return plain;
  }
  const base = mode === 'motionAd' ? emptyVideo(aspect) : createProject({ aspect, mode: 'showcase' });
  const opener = pickOpener(openerChoices(mode, aspect, getTier(), readWorkspace()), recent);
  let project = base;
  if (opener !== null) {
    try {
      const { action } = await prepareTemplateChange(base, opener.id);
      project = action.apply(base, { sceneIndex: 0 });
      remember(opener.id);
    } catch (error: unknown) {
      console.warn(`Could not open the new design on "${opener.id}".`, error);
    }
  }
  markUntouched(project);
  return project;
}
