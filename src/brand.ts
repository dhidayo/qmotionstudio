/**
 * The product's name, address and everything else that carries them, in one
 * place (D-197).
 *
 * The owner is choosing the final name and .com domain. On that day this is
 * the one file to change (docs/rename-checklist.md has the other steps, which
 * are outside the code). A guard test (src/brand.test.ts) fails if the name,
 * the short name, the watermark line, the domain or the project file
 * extension is written anywhere else in the app, and `npm run rename:check`
 * prints every place they come from.
 *
 * The legal entity, its addresses and the legal contact are not here: they
 * are in src/legal/company.ts, as placeholders that are never shown until the
 * owner supplies them. Its trading name is read from here.
 *
 * Plain values with no imports, because vite.config.ts, deploy/ and the
 * render core (which runs inside the export worker) read this file.
 */

/** A value the owner has not supplied yet. Never shown while `isPlaceholder` is true. */
export type BrandDetail = {
  readonly value: string;
  readonly isPlaceholder: boolean;
};

const NAME = 'Q Motion Studio';

export const BRAND = {
  /** The product's name, as people see it: page titles, the header, the legal pages, errors. */
  name: NAME,
  /** The installed app's name under its icon, where the full name does not fit (the PWA manifest). */
  shortName: 'Q Motion',
  /** The line drawn on a free export (src/core/render/postFx.ts). */
  watermark: `Made with ${NAME}`,
  /**
   * The name used where a file name needs one and the project has none, such
   * as an export of an untitled design: "motion-studio-1280x720.jpg".
   */
  fileStem: 'motion-studio',
  /** The site's public address today: the Cloudflare Pages project's own. Nothing renders it yet. */
  siteUrl: 'https://qmotionstudio.pages.dev',
  /** The host part of `siteUrl`. */
  domain: 'qmotionstudio.pages.dev',
  /** Where people write for help. Not yet supplied, so never shown. */
  supportEmail: { value: 'PLACEHOLDER-support@example.invalid', isPlaceholder: true } as BrandDetail,
  /** Social accounts by network ("instagram": "@handle"). None yet. */
  social: {} as Readonly<Record<string, string>>,
  /**
   * The project file (src/persist/projectFile.ts).
   *
   * `extension` is what a saved file is called. `acceptedExtensions` is every
   * extension the app has ever written: a rename adds the new one at the front
   * and keeps the old, so files people saved before the rename still open.
   * `format` is the id written inside every file. It is never shown and need
   * not change with the name; if it ever does, keep the old one accepted too.
   */
  projectFile: {
    extension: '.qmotion',
    acceptedExtensions: ['.qmotion'] as readonly string[],
    format: 'q-motion-studio-project',
    acceptedFormats: ['q-motion-studio-project'] as readonly string[],
  },
} as const;
