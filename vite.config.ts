import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';
import { ROUTE_BOOT, apacheHtaccess, cloudflareAssetsIgnore, cloudflareHeaders, cloudflareRedirects, headersFor } from './deploy/headers';
import { OPENER_MODULES } from './deploy/openers';
import { LAYOUT_MEDIA, LAYOUT_MODULES } from './deploy/layouts';
import { PAGE_MODULES } from './deploy/routes';
import { BRAND } from './src/brand';
import { HERO_POSTERS } from './src/landing/heroPosters';

/** The account's pages (D-204), always fetched afresh: see `navigateFallbackDenylist` below. */
const ACCOUNT_PAGES: readonly RegExp[] = [/^\/team(\/|$)/, /^\/account(\/|$)/, /^\/admin(\/|$)/, /^\/pricing(\/|$)/, /^\/order(\/|$)/, /^\/inbox(\/|$)/, /^\/mentions(\/|$)/];

/**
 * The host configuration, from one definition (D-094).
 *
 * Writes `_headers` and `_redirects` for Cloudflare (the Worker's asset layer,
 * D-187, and Pages) and `.htaccess` for Apache/cPanel into the build, with
 * `.assetsignore` keeping the last off the Worker; and sends the same headers
 * from `vite preview` — so `npm run e2e:prod` runs the whole suite under the real security policy
 * rather than discovering on launch day that it blocks something.
 */
function hostConfig(): Plugin {
  return {
    name: 'motion-studio:host-config',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: cloudflareHeaders() });
      this.emitFile({ type: 'asset', fileName: '_redirects', source: cloudflareRedirects() });
      this.emitFile({ type: 'asset', fileName: '.htaccess', source: apacheHtaccess() });
      this.emitFile({ type: 'asset', fileName: '.assetsignore', source: cloudflareAssetsIgnore() });
    },
  };
}

/**
 * The product's name in index.html, from src/brand.ts (D-197), so a rename is
 * one file. The page says `%BRAND_NAME%` where the name goes; this runs before
 * anything else reads the page, in the dev server and in the build alike.
 */
function brandHtml(): Plugin {
  return {
    name: 'motion-studio:brand-html',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replaceAll('%BRAND_NAME%', BRAND.name),
    },
  };
}

function previewHeaders(): Plugin {
  return {
    name: 'motion-studio:preview-headers',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        for (const [name, value] of Object.entries(headersFor(req.url ?? '/'))) res.setHeader(name, value);
        next();
      });
    },
  };
}

/**
 * The opening designs' code, fetched with the editor rather than after it
 * (D-171, deploy/openers.ts).
 *
 * Each opener's chunk and the chunks it imports in turn are named in the page
 * as `modulepreload` links, after the editor's own. The editor's entry chunk
 * is left out — the page already loads it — and so is anything it pulls in
 * statically, which is already on its way.
 *
 * Each device's layout the same way (D-173, deploy/layouts.ts): the phone's
 * chunks and the wide layout's behind media queries that match `useLayout`,
 * so a device fetches only its own; the chunks both share, for any device.
 *
 * Since the landing page (D-175, deploy/routes.ts) the editor is a chunk of
 * its own, and none of this may download for someone reading the landing
 * page. So the links go in a `<template>` per page — inert until used — and
 * `public/route-boot.js`, written into the page, puts the opened page's to
 * use as the head is read; the landing page uses the studio's again once it
 * has loaded and is idle, so Open Studio opens at once.
 */
function preloadOpeners(): Plugin {
  return {
    name: 'motion-studio:preload-openers',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        const bundle = context.bundle;
        if (bundle === undefined) return html;
        const chunks = Object.values(bundle).filter((output) => output.type === 'chunk');
        const eager = new Set<string>();
        const visitEager = (fileName: string): void => {
          if (eager.has(fileName)) return;
          eager.add(fileName);
          const chunk = chunks.find((c) => c.fileName === fileName);
          for (const next of chunk?.imports ?? []) visitEager(next);
        };
        for (const entry of chunks.filter((c) => c.isEntry)) visitEager(entry.fileName);

        const closure = (fileName: string, into: Set<string>): Set<string> => {
          if (into.has(fileName) || eager.has(fileName)) return into;
          into.add(fileName);
          const chunk = chunks.find((c) => c.fileName === fileName);
          for (const next of chunk?.imports ?? []) closure(next, into);
          return into;
        };
        const chunkOf = (path: string, list: string): string => {
          const named = (id: string | null): boolean => id?.replaceAll('\\', '/').endsWith(`/${path}`) === true;
          // Its own chunk; or, where Rollup kept no facade for it (the studio's entry, D-175), the chunk holding it.
          const chunk = chunks.find((c) => named(c.facadeModuleId)) ?? chunks.find((c) => c.moduleIds.some(named));
          // A missing module is a build mistake: say so rather than quietly preloading nothing.
          if (chunk === undefined) throw new Error(`${list} names ${path}, which is not a chunk of its own in this build.`);
          return chunk.fileName;
        };

        const wanted = closure(chunkOf(PAGE_MODULES.studio, 'deploy/routes.ts'), new Set());
        for (const path of OPENER_MODULES) closure(chunkOf(path, 'deploy/openers.ts'), wanted);

        const phone = closure(chunkOf(LAYOUT_MODULES.phone, 'deploy/layouts.ts'), new Set());
        const wide = closure(chunkOf(LAYOUT_MODULES.wide, 'deploy/layouts.ts'), new Set());
        const media = new Map<string, string | undefined>();
        for (const fileName of phone) media.set(fileName, wide.has(fileName) ? undefined : LAYOUT_MEDIA.phone);
        for (const fileName of wide) if (!phone.has(fileName)) media.set(fileName, LAYOUT_MEDIA.wide);

        const landing = closure(chunkOf(PAGE_MODULES.landing, 'deploy/routes.ts'), new Set());
        const legal = closure(chunkOf(PAGE_MODULES.legal, 'deploy/routes.ts'), new Set());

        const link = (fileName: string, query?: string): string =>
          `<link rel="modulepreload" crossorigin href="/${fileName}"${query === undefined ? '' : ` media="${query}"`}>`;
        const template = (id: string, links: readonly string[]): string =>
          `<template id="${id}">${links.join('')}</template>`;
        const studio = template('studio-preload', [
          ...[...wanted].map((fileName) => link(fileName)),
          ...[...media].filter(([fileName]) => !wanted.has(fileName)).map(([fileName, query]) => link(fileName, query)),
        ]);
        /*
         * The templates, then the boot script written into the page itself, in
         * place of the page's `<script src="/route-boot.js">`: run as the head
         * is read, it starts the opened page's downloads at once. Fetched as a
         * file, it cost a round trip before any of them began — 0.6s of a phone
         * on Fast 3G. The security policy allows this one script by its hash
         * (deploy/headers.ts), and still no other inline script.
         */
        const tag = '<script src="/route-boot.js"></script>';
        if (!html.includes(tag)) throw new Error(`index.html must load the boot script as ${tag}.`);
        const pages = [
          template('landing-preload', [...landing].map((fileName) => link(fileName))),
          // The legal pages (D-194): their own small chunk, nothing of the editor's.
          template('legal-preload', [...legal].map((fileName) => link(fileName))),
          // The landing page's hero stills (D-236), applied at `/` only: the tall one is the first screen's largest picture.
          template('hero-preload', [
            `<link rel="preload" as="image" href="${HERO_POSTERS.tall}" fetchpriority="high">`,
            `<link rel="preload" as="image" href="${HERO_POSTERS.square}">`,
          ]),
        ].join('');
        return html.replace(tag, `${studio}${pages}<script>${ROUTE_BOOT}</script>`);
      },
    },
  };
}

/*
 * Where Vite keeps its pre-bundled dependencies (D-228). By default that is
 * node_modules/.vite, so several checkouts sharing one node_modules share one
 * cache: one server re-bundling it answers the others' pages with "504
 * Outdated Optimize Dep", and the editor never loads. STOVIDA_VITE_CACHE gives
 * each server a folder of its own; unset, Vite's default stands.
 */
const viteCache = process.env['STOVIDA_VITE_CACHE'];

export default defineConfig({
  ...(viteCache !== undefined && viteCache !== '' ? { cacheDir: viteCache } : {}),
  plugins: [
    brandHtml(),
    react(),
    tailwindcss(),
    hostConfig(),
    preloadOpeners(),
    previewHeaders(),
    /*
     * §13: "PWA via vite-plugin-pwa, installable, offline-capable".
     *
     * Offline is not a nicety here — §9 says nothing ever leaves the device,
     * so an editor that stops working without a network would be failing at
     * its own premise. Everything it needs is already local: the templates are
     * bundled, the media is in IndexedDB, and the encoders are the browser's.
     */
    VitePWA({
      /*
       * A new version takes over by itself (D-205). Under D-171's 'prompt' it
       * waited for a "Reload" on a notice most devices never showed, so phones
       * kept a very old version for weeks. src/update/ decides what each open
       * page does once it has.
       */
      registerType: 'autoUpdate',
      // Registered by the app once the editor is up and idle (src/pwa.ts), not
      // on page load, where its download competed with the first visit (D-112).
      injectRegister: false,
      includeAssets: ['favicon.svg', 'favicon-32.png', 'favicon-48.png', 'apple-touch-icon.png', 'brand-mark.png'],
      manifest: {
        name: BRAND.name,
        short_name: BRAND.shortName,
        description: 'Turn your photos into posts and videos that move.',
        // Paper, the landing page's and the studio's own colour (D-174, D-175).
        theme_color: '#f7f2ea',
        background_color: '#f7f2ea',
        display: 'standalone',
        orientation: 'any',
        // The installed app opens Home (D-213 decision 1), as a signed-in visit to / does.
        start_url: '/home',
        scope: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        /*
         * The code is precached — every template, the WASM decoder that makes
         * HEIC work at all, the export worker — so the app opens and works
         * offline once visited.
         *
         * The pictures are not (D-112). Precaching every design's poster and
         * every sample photograph was 2.7MB downloaded on a first visit before
         * anyone had asked to see them, on whatever connection the phone had.
         * They are cached the first time they are shown instead, so what has
         * been seen is there offline and nothing else is fetched for nothing.
         */
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,wasm}'],
        /*
         * Every address that is the page itself — `/`, `/studio` (D-175) and `/home` —
         * is the precached index.html offline, which `route-boot.js` then
         * opens as the right page. Files with an extension are not pages.
         */
        navigateFallback: 'index.html',
        /*
         * Nor are the account's pages (D-204): the team console, the profile,
         * the admin console, pricing and ordering. Their navigations go to
         * the network, so they are never yesterday's version kept by the
         * service worker; their hashed files then come from the network too
         * where the precache does not have them. Offline they say so, as a
         * page that needs the account must. The studio keeps working
         * offline, with its own "a new version is ready" notice (D-171).
         * So does Home (D-213, D-216): it is where the installed app opens,
         * so it must open offline too. It shows the designs on this device
         * and says the account's parts wait for a connection.
         *
         * Nor is anything under /api (D-187): the account server's answers,
         * and Google's return to /api/auth/callback/google, which must reach
         * the server rather than be answered with the cached page. Nothing
         * under /api is cached at all: no rule below matches it, and the
         * precache holds only the build's files.
         */
        navigateFallbackDenylist: [/\/[^/?]+\.[^/?]+$/, /^\/api(\/|$)/, ...ACCOUNT_PAGES],
        // Takes over the open page as soon as it is ready, as it did when the
        // plugin registered it; a late registration must not mean "offline
        // only from the next visit".
        clientsClaim: true,
        /*
         * And an update no longer waits (D-205, replacing D-171's wait). The
         * new worker calls skipWaiting itself, in its own install, so it
         * takes over even on a device whose open page runs a version from
         * before this, which never sends it the message to. The next
         * navigation or reload then gets the new app. A page still running
         * the old code whose lazy files are now gone reloads once for them
         * (src/update/updates.ts `watchForMissingFiles`), the studio saving
         * first; src/update/policy.ts says when an open page reloads.
         */
        skipWaiting: true,
        // The old version's precache is removed once the new one is in charge.
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /^\/(thumbs|samples|samples\/hero)\/[^/]+\.webp$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'pictures',
              // Every card's poster, and the samples and the landing's copies of them, with room to grow.
              expiration: { maxEntries: 600 },
            },
          },
          {
            /*
             * The sound library (D-156), the same way: each sound is cached
             * the first time it is listened to or used, so a project that
             * uses it plays offline, and nobody downloads 4MB of sounds they
             * never chose.
             */
            urlPattern: ({ url }) => /^\/sounds\/[^/]+\.wav$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'sounds',
              expiration: { maxEntries: 40 },
            },
          },
        ],
        // A 30s 1080p encode is nothing next to the WASM decoder; the default
        // 2MB cap would silently skip it and break HEIC on a second visit.
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
      },
      // Left off in development: a service worker caching the dev server is a
      // reliable way to spend an afternoon debugging yesterday's code.
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    // Bind IPv4 explicitly. Left to itself, Vite listens on [::1] only, and
    // `localhost` resolves to both ::1 and 127.0.0.1 — so whether a browser
    // reaches the dev server comes down to which family it happens to try
    // first. Pass `--host` when you need it reachable from a phone on the LAN.
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    /*
     * The account API (D-187): `npm run dev:full` sets API_PROXY and runs the
     * Worker (`wrangler dev`) beside Vite, so /api is the local server and its
     * local D1. Plain `npm run dev` has no API; the studio works signed out.
     * The browser's own address is kept (changeOrigin off): the server checks
     * it against its trusted origins.
     */
    proxy: process.env['API_PROXY'] ? { '/api': { target: process.env['API_PROXY'], changeOrigin: false } } : {},
  },
  build: {
    target: 'es2022',
    // Surfaces §14's cold-load budget as a build-time warning rather than a surprise.
    chunkSizeWarningLimit: 500,
  },
  worker: { format: 'es' },
});
