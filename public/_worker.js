/**
 * The old address's last job (D-233, day 90): send every visit to the new one.
 *
 * Cloudflare Pages runs this file in front of the site ("advanced mode"), so
 * no page of the old site is served any more. A visit keeps its path and query:
 * /studio goes to /studio there, /privacy to /privacy. The forward is permanent
 * (301), so browsers and search engines remember it.
 *
 * One file is left alone: /sw.js. Devices that installed the old site hold an
 * offline copy, run by a service worker, and they ask for /sw.js to look for an
 * update. If that request were forwarded too, the browser would reject the
 * answer, keep the old worker and go on showing the old site from its offline
 * copy for good. Served as it is, /sw.js is now a worker that removes itself
 * and the offline copy, then reloads the page, which this file then forwards
 * (vite.config.ts, `selfDestroying`).
 */
const NEW_ORIGIN = 'https://stovida.com';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/sw.js') return env.ASSETS.fetch(request);
    return Response.redirect(NEW_ORIGIN + url.pathname + url.search, 301);
  },
};
