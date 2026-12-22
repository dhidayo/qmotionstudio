import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAllTemplates } from '@/templates/registry';
import { TEMPLATE_MANIFEST } from '@/templates/manifest';
import { AI_CATALOGUE_TEXT, AI_TEMPLATE_FACTS } from './catalogue.generated';
import { catalogueText, generatedFile, templateFacts } from './catalogue';

/*
 * The AI catalogue (D-230) is generated from the templates' code. When a
 * template changes and the file is not regenerated, the model would be told
 * about slots that no longer exist, and the validator would trim words to
 * old lengths. This fails first: run `npx tsx scripts/ai-catalogue.ts`.
 */
describe('AI catalogue', () => {
  it('is in step with the templates', async () => {
    const facts = templateFacts(await loadAllTemplates());
    const onDisk = readFileSync(resolve(process.cwd(), 'src/ai/catalogue.generated.ts'), 'utf8');
    expect(onDisk, 'run `npx tsx scripts/ai-catalogue.ts`').toBe(generatedFile(facts));
    expect(AI_TEMPLATE_FACTS).toEqual(facts);
    expect(AI_CATALOGUE_TEXT).toBe(catalogueText(facts));
  });

  it('lists every template once, and offers no unlisted design', () => {
    expect(AI_TEMPLATE_FACTS.map((fact) => fact.id).sort()).toEqual(TEMPLATE_MANIFEST.map((t) => t.id).sort());
    const lines = AI_CATALOGUE_TEXT.split('\n');
    expect(lines.some((line) => line.startsWith('blank |'))).toBe(false);
    for (const fact of AI_TEMPLATE_FACTS) {
      if (!fact.listed) continue;
      expect(lines.filter((line) => line.startsWith(`${fact.id} |`))).toHaveLength(1);
    }
  });

  it('stays small enough to send with every request', () => {
    // About four characters a token: a budget of roughly 12,000 tokens.
    expect(AI_CATALOGUE_TEXT.length).toBeLessThan(48_000);
  });
});
