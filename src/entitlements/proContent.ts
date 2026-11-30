/**
 * What in an export is Pro, and whether exporting it asks the person to sign
 * in (D-177).
 *
 * The owner: "You will allow users to go to the Studio and only let signed
 * out users to sign-in when exporting … users do not need to login before
 * they do anything on the app", and then: "The sign-in to export is only
 * applicable when pro content is used." So an export of Free content never
 * asks, signed in or not; an export that uses something Pro asks a signed-out
 * person to sign in first.
 *
 * "Pro" is exactly what §12's limits gate (`getLimits` in ./index.ts), read
 * against the Free plan, so the two can never disagree:
 *
 *   design     a Pro design (`proTemplates`), in any scene, or the Pro ad a
 *              video was made from.
 *   videoClip  a video clip on top (`customMedia`).
 *   length     a video longer than Free allows for its mode (`maxDurationMs`).
 *   size       a picture larger than Free saves (`maxImageShortEdge`).
 *
 * Not the missing watermark: that follows the plan, not the export, and
 * counting it would make every export on Pro ask, whatever it holds. Video
 * resolutions (720p, 1080p) are for everyone.
 *
 * Pure, on what the export will make, so a real account flow can ask the
 * same question later, and the export window asks it at its own Export, where
 * the size is known.
 */
import type { Project } from '@/document/types';
import { summaryFor } from '@/templates/manifest';
import { getLimits } from './index';

export type ProFeature = 'design' | 'videoClip' | 'length' | 'size';

/** What is being made: a video, or one picture with its short edge in pixels. */
export type ExportChoice =
  | { readonly kind: 'video'; readonly durationMs: number }
  | { readonly kind: 'image'; readonly shortEdge: number };

const isPro = (id: string | undefined): boolean => id !== undefined && summaryFor(id)?.tier === 'pro';

/** The Pro things this export uses, in the order the prompt names them; empty for a Free export. */
export function proFeaturesIn(project: Project, choice: ExportChoice): readonly ProFeature[] {
  const free = getLimits('free', project.mode);
  const found: ProFeature[] = [];
  if (isPro(project.sourceAdTemplateId) || project.scenes.some((scene) => isPro(scene.templateId))) found.push('design');
  if (project.overlays.some((overlay) => overlay.content.kind === 'customMedia')) found.push('videoClip');
  if (choice.kind === 'video' && choice.durationMs > free.maxDurationMs) found.push('length');
  if (choice.kind === 'image' && choice.shortEdge > free.maxImageShortEdge) found.push('size');
  return found;
}

/** Whether this export asks to sign in first: signed out, and something in it is Pro. */
export function exportNeedsAccount(project: Project, choice: ExportChoice, signedIn: boolean): boolean {
  return !signedIn && proFeaturesIn(project, choice).length > 0;
}

const NAMES: Record<ProFeature, string> = {
  design: 'a Pro design',
  videoClip: 'a video clip',
  length: 'a video longer than Free allows',
  size: 'a picture larger than Free saves',
};

/** "a Pro design and a video clip", for the prompt to say why it asks. */
export function describeProFeatures(features: readonly ProFeature[]): string {
  const names = features.map((feature) => NAMES[feature]);
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`;
}
