import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * One word: "designs" (D-213, D-215). The list of designs has one name,
 * "All designs"; the studio's old names for it must not come back in words
 * people read. Comments may still tell the history, and code identifiers,
 * database and store names keep their old words (D-197, D-198). The studio's
 * own folders only: the legal pages and the landing page say "your projects"
 * in their own sentences, changed with their own reviews.
 */

const STUDIO = ['src/ui', 'src/account', 'src/state', 'src/document', 'src/cloud', 'src/entry'];

const RETIRED = [/Switch project/i, /Your projects/i, /Open project file/i, /Save project file/i, /Untitled project/i];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The source without its comments: block comments (JSX ones included) and line comments. */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

describe('the studio calls the work "designs" (D-215)', () => {
  it('says no "Switch project", "Your projects", "project file" or "Untitled project" anywhere people read', () => {
    const found = STUDIO.flatMap(files).flatMap((path) => {
      const code = withoutComments(readFileSync(path, 'utf8'));
      return RETIRED.filter((words) => words.test(code)).map((words) => `${path}: ${words.source}`);
    });
    expect(found).toEqual([]);
  });
});
