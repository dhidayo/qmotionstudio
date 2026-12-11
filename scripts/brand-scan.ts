import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { BRAND } from '../src/brand';

/**
 * Finds the product's name, address and file extension in the repository
 * (D-197), for the guard test (src/brand.test.ts) and `npm run rename:check`.
 *
 * Plain Node with no dependencies, so the test and the script read the same
 * rules.
 */

export type Term = {
  readonly label: string;
  readonly text: string;
  /** Written only in src/brand.ts: anywhere else outside the history files fails the guard test. */
  readonly guarded: boolean;
  readonly note?: string;
};

export type Hit = { readonly file: string; readonly line: number; readonly text: string; readonly term: Term };

/** What a rename changes, and the stable ids that carry the old name but must not change. */
export function brandTerms(): readonly Term[] {
  return [
    { label: 'product name', text: BRAND.name, guarded: true },
    { label: 'short name', text: BRAND.shortName, guarded: true },
    { label: 'watermark line', text: BRAND.watermark, guarded: true },
    { label: 'domain', text: BRAND.domain, guarded: true },
    ...BRAND.projectFile.acceptedExtensions.map((extension): Term => ({ label: 'project file extension', text: extension, guarded: true })),
    {
      label: 'file stem',
      text: BRAND.fileStem,
      guarded: false,
      note: 'The export file name fallback is BRAND.fileStem; the "motion-studio-*" IndexedDB stores and Vite plugin names share the text but are stable ids: renaming the stores loses everyone\'s projects.',
    },
    {
      label: 'project format id',
      text: BRAND.projectFile.format,
      guarded: false,
      note: 'Written inside every project file. It need not change; if it does, keep the old one in BRAND.projectFile.acceptedFormats.',
    },
    {
      label: 'earlier working title',
      text: 'Motion Studio',
      guarded: false,
      note: 'The working title before the current name: history files and the package name.',
    },
    {
      label: 'placeholder test card',
      text: 'MOTION STUDIO',
      guarded: false,
      note: 'The words on the frame drawn while a design has not loaded (src/core/render/placeholder.ts), the earlier working title.',
    },
  ];
}

/** Files whose words are history or about the rename itself: they keep the name they were written with. */
export const HISTORY_FILES: readonly string[] = [
  'src/brand.ts',
  'DECISIONS.md',
  'README.md',
  'DESIGN.md',
  'BUILD-SPEC.md',
  'CLAUDE.md',
  'package-lock.json',
  'Hosting Motion Studio.html',
  'Motion Studio on Phones.html',
];

/** Pictures that carry the name in their own words (an SVG's <title>): redrawn with the logo, in the rename checklist. */
export const PICTURES: readonly string[] = ['public/favicon.svg', 'brand/q-mark.svg'];

export const HISTORY_DIRS: readonly string[] = ['docs/'];

const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-ssr', 'coverage', '.git', '.claude', '.vite', 'graphify-out', 'test-results', 'playwright-report', 'blob-report', '.playwright']);
const TEXT = /\.(ts|tsx|js|mjs|cjs|json|jsonc|html|css|md|txt|svg|yml|yaml|webmanifest|toml)$/;

export function isHistory(file: string): boolean {
  return HISTORY_FILES.includes(file) || PICTURES.includes(file) || HISTORY_DIRS.some((dir) => file.startsWith(dir));
}

/** Every text file in the repository, as a path relative to `root` with forward slashes. */
export function textFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const path = join(dir, name);
      const rel = relative(root, path).split(sep).join('/');
      if (statSync(path).isDirectory()) walk(path);
      // Each builder's own Playwright and Vite settings, never committed.
      else if (TEXT.test(name) && !name.endsWith('.local.config.ts')) out.push(rel);
    }
  };
  walk(root);
  return out.sort();
}

/** The term as itself, not the start of a longer word: an extension, but not a domain that begins with it. */
function matches(line: string, term: string): boolean {
  for (let at = line.indexOf(term); at >= 0; at = line.indexOf(term, at + 1)) {
    if (!/[A-Za-z0-9_]/.test(line.charAt(at + term.length))) return true;
  }
  return false;
}

/** Every line that holds one of the terms. A line with the full name is not also reported for the short one. */
export function scan(root: string, terms: readonly Term[] = brandTerms()): Hit[] {
  const hits: Hit[] = [];
  for (const file of textFiles(root)) {
    const lines = readFileSync(join(root, file), 'utf8').split('\n');
    lines.forEach((text, i) => {
      const found = terms.filter((term) => matches(text, term.text));
      for (const term of found) {
        const covered = found.some((other) => other !== term && other.text.includes(term.text));
        if (!covered) hits.push({ file, line: i + 1, text: text.trim(), term });
      }
    });
  }
  return hits;
}

/** The files that read the brand module, so the owner can see where each value goes. */
export function readers(root: string): string[] {
  return textFiles(root).filter((file) => {
    if (file === 'src/brand.ts' || !/\.(ts|tsx)$/.test(file)) return false;
    return /from '(@\/brand|(\.\.?\/)+(src\/)?brand)'/.test(readFileSync(join(root, file), 'utf8'));
  });
}
