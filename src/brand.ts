/**
 * The product's name, address and everything else that carries them, in one
 * place (D-197). The product is Stovida (D-198), formerly Q Motion Studio.
 *
 * A rename is this one file (docs/rename-checklist.md has the other steps,
 * which are outside the code). A guard test (src/brand.test.ts) fails if the
 * name, the short name, the watermark line, the domain, a file extension or
 * a former name is written anywhere else in the app, and
 * `npm run rename:check` prints every place they come from.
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

const NAME = 'Stovida';

/**
 * The names the product has had before (D-198). Kept so that files saved
 * under them still open and so the guard test can tell if the old name
 * creeps back into the app. Never shown.
 */
export const FORMERLY = {
  name: 'Q Motion Studio',
  shortName: 'Q Motion',
  projectExtension: '.qmotion',
  projectFormat: 'q-motion-studio-project',
  kitExtension: '.qbrand',
  kitFormat: 'q-motion-studio-brand-kit',
} as const;

export const BRAND = {
  /** The product's name, as people see it: page titles, the header, the legal pages, errors. */
  name: NAME,
  /** The installed app's name under its icon, where the full name does not fit (the PWA manifest). */
  shortName: NAME,
  /**
   * How to say the name, shown once on the landing page beside it. Written
   * for reading, not for a screen reader: the page hides it from them, since
   * they say the name itself.
   */
  pronunciation: 'sto-VEE-da',
  /**
   * What the name means, said after it on the landing page ("Stovida: stories,
   * brought to life."), so it starts in lower case: stories ("sto") and life
   * ("vida").
   */
  tagline: 'stories, brought to life.',
  /** The line drawn on a free export (src/core/render/postFx.ts). */
  watermark: `Made with ${NAME}`,
  /**
   * The name used where a file name needs one and the project has none, such
   * as an export of an untitled design: "stovida-1280x720.jpg".
   */
  fileStem: 'stovida',
  /**
   * The site's public address today: the Cloudflare Pages project's own. The
   * product's own .com is not connected yet (docs/rename-checklist.md).
   * Nothing renders it yet.
   */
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
   * extension the app has ever written, newest first: files people saved
   * before a rename still open. `format` is the id written inside every file,
   * never shown; `acceptedFormats` keeps every id the app has written.
   */
  projectFile: {
    extension: '.stovida',
    acceptedExtensions: ['.stovida', FORMERLY.projectExtension] as readonly string[],
    format: 'stovida-project',
    acceptedFormats: ['stovida-project', FORMERLY.projectFormat] as readonly string[],
  },
  /** The brand kit file (src/brand/kitFile.ts, D-196), on the same terms as the project file. */
  kitFile: {
    extension: '.stovidakit',
    acceptedExtensions: ['.stovidakit', FORMERLY.kitExtension] as readonly string[],
    format: 'stovida-brand-kit',
    acceptedFormats: ['stovida-brand-kit', FORMERLY.kitFormat] as readonly string[],
  },
} as const;
