import type { Aspect } from '@/core/types';
import { ASPECTS } from '@/core/types';
import { SOUND_LIBRARY } from '@/audio/library';
import { KIT_FONTS } from '@/brand/kit';
import { SYSTEM_FONTS } from '@/fonts/registry';
import { summaryFor } from '@/templates/manifest';
import { DESIGN_PURPOSES, VIDEO_PURPOSES, purposeOf, type Purpose } from '@/templates/purpose';
import { LOOK_PRESETS } from '@/templates/_shared/look';
import type { Template, Tier } from '@/templates/schema';

/**
 * What the model may choose from (D-230), and what the plan validator checks
 * a choice against: every template's facts, and the same facts written as
 * one line per template for the model's system prompt.
 *
 * Slot definitions live in each family's code, loaded lazily (registry.ts),
 * so neither the client nor the Worker can read them without loading every
 * family. `scripts/ai-catalogue.ts` loads them once and writes
 * `catalogue.generated.ts`; `catalogue.test.ts` fails when that file is out
 * of step with the templates.
 *
 * Pure: the templates are handed in.
 */

export type SlotFact = {
  readonly id: string;
  readonly max: number;
  /** The face the template draws it in: 'headline', 'body' or a face of its own. */
  readonly font: string;
  readonly list?: 'words' | 'numbers';
  readonly sep?: string;
};

export type DesignFact = {
  readonly kind: 'scene';
  readonly id: string;
  readonly name: string;
  readonly purpose: Purpose;
  readonly tier: Tier;
  /** False for designs reached another way (Blank); never offered to the model. */
  readonly listed: boolean;
  readonly aspects: readonly Aspect[];
  readonly minMs: number;
  readonly maxMs: number;
  readonly defaultMs: number;
  readonly photos: { readonly min: number; readonly max: number; readonly default: number };
  readonly logo: boolean;
  readonly slots: readonly SlotFact[];
};

export type FilmFact = {
  readonly kind: 'ad';
  readonly id: string;
  readonly name: string;
  readonly purpose: Purpose;
  readonly tier: Tier;
  readonly listed: boolean;
  readonly aspects: readonly Aspect[];
  readonly minMs: number;
  readonly maxMs: number;
  readonly beats: readonly { readonly templateId: string; readonly durationMs: number }[];
};

export type TemplateFact = DesignFact | FilmFact;

/** The facts of every template, sorted by id so the generated file is stable. */
export function templateFacts(templates: readonly Template[]): TemplateFact[] {
  return [...templates]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((template): TemplateFact => {
      const listed = summaryFor(template.id)?.listed !== false;
      const purpose = purposeOf({ id: template.id, kind: template.kind });
      const common = {
        id: template.id,
        name: template.name,
        purpose,
        tier: template.tier,
        listed,
        aspects: [...template.supportedAspects],
        minMs: template.minDurationMs,
        maxMs: template.maxDurationMs,
      };
      if (template.kind === 'ad') {
        return { kind: 'ad', ...common, beats: template.scenes.map((beat) => ({ templateId: beat.templateId, durationMs: beat.durationMs })) };
      }
      return {
        kind: 'scene',
        ...common,
        defaultMs: template.defaultDurationMs,
        photos: { min: template.photoSlots.min, max: template.photoSlots.max, default: template.photoSlots.default },
        logo: template.supportsLogo,
        slots: template.textSlots.map((slot) => ({
          id: slot.id,
          max: slot.maxChars,
          font: slot.defaultStyle.fontId ?? 'body',
          ...(slot.list === undefined ? {} : { list: slot.list }),
          ...(slot.list === undefined ? {} : { sep: slot.listSeparator ?? ',' }),
        })),
      };
    });
}

const seconds = (ms: number): string => `${String(Math.round(ms / 100) / 10)}s`;

function aspectsText(aspects: readonly Aspect[]): string {
  return aspects.length === ASPECTS.length ? 'all shapes' : aspects.join(',');
}

function slotText(slot: SlotFact): string {
  const list = slot.list === undefined ? '' : ` list "${slot.sep ?? ','}"`;
  return `${slot.id}≤${String(slot.max)}${list}`;
}

/** Background music a video may take. */
export const AI_MUSIC = SOUND_LIBRARY.filter((sound) => sound.kind === 'background');

/**
 * The catalogue as the model reads it: one line a template, then the
 * purposes, looks, fonts and music. Plain and compact; nothing in it changes
 * from request to request, so it is cached with the system prompt.
 */
export function catalogueText(facts: readonly TemplateFact[]): string {
  const byId = new Map(facts.map((fact) => [fact.id, fact]));
  const lines: string[] = [];
  lines.push('# Designs (scene templates)');
  lines.push('id | name | purpose | tier | photos min-max | seconds min-default-max | shapes | logo | text slots (id≤max characters)');
  for (const fact of facts) {
    if (fact.kind !== 'scene' || !fact.listed) continue;
    lines.push([
      fact.id,
      fact.name,
      fact.purpose,
      fact.tier,
      `photos ${String(fact.photos.min)}-${String(fact.photos.max)}`,
      `${seconds(fact.minMs)}-${seconds(fact.defaultMs)}-${seconds(fact.maxMs)}`,
      aspectsText(fact.aspects),
      fact.logo ? 'logo' : 'no logo',
      fact.slots.length === 0 ? 'no text' : fact.slots.map(slotText).join('; '),
    ].join(' | '));
  }
  lines.push('');
  lines.push('# Films (whole videos; their beats are designs above, in order)');
  lines.push('id | name | purpose | tier | shapes | beats (design id seconds)');
  for (const fact of facts) {
    if (fact.kind !== 'ad' || !fact.listed) continue;
    lines.push([
      fact.id,
      fact.name,
      fact.purpose,
      fact.tier,
      aspectsText(fact.aspects),
      fact.beats.map((beat) => `${beat.templateId} ${seconds(beat.durationMs)}`).join('; '),
    ].join(' | '));
    // Every beat's design is listed above; a film's beats never name an unlisted one.
    for (const beat of fact.beats) if (!byId.has(beat.templateId)) throw new Error(`Film ${fact.id} names an unknown design ${beat.templateId}.`);
  }
  lines.push('');
  lines.push(`# Image purposes: ${DESIGN_PURPOSES.join('; ')}`);
  lines.push(`# Video purposes: ${VIDEO_PURPOSES.join('; ')}`);
  lines.push('');
  lines.push('# Looks (lookId: tone, background, text, accent)');
  for (const look of LOOK_PRESETS) lines.push(`${look.id}: ${look.tone}, ${look.palette.bg}, ${look.palette.ink}, ${look.palette.accent}`);
  lines.push('brand: the person\'s brand colours (only when they have a brand kit)');
  lines.push('design: the design\'s own look');
  lines.push('');
  const fontLabel = new Map(SYSTEM_FONTS.map((font) => [font.id, font.label]));
  lines.push(`# Fonts: design (the design's own), ${KIT_FONTS.map((id) => (fontLabel.has(id) ? `${id} (${fontLabel.get(id) ?? ''})` : id)).join(', ')}`);
  lines.push('');
  lines.push('# Music (videos only; "" for none)');
  for (const sound of AI_MUSIC) lines.push(`${sound.id}: ${sound.blurb}`);
  return lines.join('\n');
}

/** The generated file's text, for the script to write and the test to compare. */
export function generatedFile(facts: readonly TemplateFact[]): string {
  return [
    '// Generated by `npx tsx scripts/ai-catalogue.ts` (D-230). Do not edit by hand:',
    '// src/ai/catalogue.test.ts fails when this is out of step with the templates.',
    "import type { TemplateFact } from './catalogue';",
    '',
    `export const AI_TEMPLATE_FACTS: readonly TemplateFact[] = ${JSON.stringify(facts)};`,
    '',
    `export const AI_CATALOGUE_TEXT = ${JSON.stringify(catalogueText(facts))};`,
    '',
  ].join('\n');
}
