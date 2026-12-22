import { readdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import type { Template } from '../src/templates/schema';
import { AD_FILM_TEMPLATES, SCENE_VARIANTS, type SceneVariant } from '../src/templates/catalog';
import { generatedFile, templateFacts } from '../src/ai/catalogue';

/**
 * `npx tsx scripts/ai-catalogue.ts` (D-230): writes src/ai/catalogue.generated.ts,
 * the templates as the AI design plans see them.
 *
 * Loads every template the way scripts/lint-templates.ts does — the files on
 * disk, then the catalogue's variants through their families' code, then the
 * films — since the registry's glob is a Vite transform plain Node lacks.
 * Run it whenever a template's slots, photos, durations or tier change;
 * src/ai/catalogue.test.ts fails until it is.
 */

const TEMPLATE_ROOT = resolve(process.cwd(), 'src/templates');
const IGNORED_DIRS = new Set(['_shared', '_demo', '_catalog', '_families', '_test']);
const OUT = resolve(process.cwd(), 'src/ai/catalogue.generated.ts');

async function templateFiles(): Promise<string[]> {
  const entries = await readdir(TEMPLATE_ROOT, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || IGNORED_DIRS.has(entry.name)) continue;
    const inner = await readdir(resolve(TEMPLATE_ROOT, entry.name), { withFileTypes: true });
    for (const file of inner) {
      if (file.isFile() && file.name.endsWith('.ts') && !file.name.endsWith('.test.ts')) files.push(resolve(TEMPLATE_ROOT, entry.name, file.name));
    }
  }
  return files.sort();
}

async function main(): Promise<void> {
  const templates: Template[] = [];
  for (const file of await templateFiles()) {
    const module = (await import(pathToFileURL(file).href)) as { default?: Template };
    if (module.default) templates.push(module.default);
  }
  const families = new Map<string, (variant: SceneVariant) => Template>();
  for (const variant of SCENE_VARIANTS) {
    let make = families.get(variant.family);
    if (!make) {
      const module = (await import(pathToFileURL(resolve(TEMPLATE_ROOT, '_families', `${variant.family}.ts`)).href)) as { create?: (v: SceneVariant) => Template };
      if (!module.create) throw new Error(`Family "${variant.family}" exports no create().`);
      make = module.create;
      families.set(variant.family, make);
    }
    templates.push(make(variant));
  }
  templates.push(...AD_FILM_TEMPLATES);

  const facts = templateFacts(templates);
  const text = generatedFile(facts);
  await writeFile(OUT, text);
  const catalogue = /export const AI_CATALOGUE_TEXT = (".*");/.exec(text)?.[1] ?? '""';
  const chars = (JSON.parse(catalogue) as string).length;
  console.log(`Wrote ${OUT}: ${String(facts.length)} templates; catalogue ${String(chars)} characters, about ${String(Math.round(chars / 4))} tokens.`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
