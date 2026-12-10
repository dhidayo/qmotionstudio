/**
 * The pages and their code (D-175, D-194).
 *
 * `/` is the landing page and `/studio` the editor; `public/route-boot.js`
 * chooses between them before the page draws. Each page's entry is a chunk
 * of its own. The build names each page's chunks in a `<template>` of
 * `modulepreload` links (vite.config.ts), and the boot script puts only the
 * opened page's to use: the landing page is drawn without the editor's code
 * being downloaded, and the editor keeps D-171's and D-173's preloads.
 *
 * Every host must serve the page itself at `/studio` (deploy/headers.ts), and
 * the service worker serves it there offline (its navigation fallback).
 *
 * Plain values with no imports, because vite.config.ts reads this file.
 */
export const PAGE_MODULES = {
  landing: 'src/landing/boot.tsx',
  studio: 'src/studio/boot.tsx',
  legal: 'src/legal/boot.tsx',
} as const;

/**
 * The legal pages (D-194): the privacy policy, terms, cookies, refunds and
 * the accessibility statement. Each is the page itself at its own address,
 * opened by `public/route-boot.js` for everyone, signed in or not, with the
 * legal chunk alone.
 */
export const LEGAL_PATHS = ['/privacy', '/terms', '/cookies', '/refunds', '/accessibility'] as const;
