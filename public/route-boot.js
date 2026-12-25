// Which page this address opens, decided before anything is drawn (D-175).
//
// "On the landing page, I should be able to click on Open Studio … and if
// logged in, redirect to the designer view until signed out to come back to
// landing page." `/` is the landing page and `/studio` the editor. Signed in is
// an account on the server (D-187); this browser keeps only a mark that it was
// signed in when last asked, `ms.account` (src/account/account.ts), which the
// app corrects as soon as the server answers. The old record of signing in on
// this device, `ms.session`, is removed here, as each page opens.
//
// Decided here, in a plain script that runs as the page is read, so a person
// who is signed in never sees the landing page flash before the editor, and
// each page's code starts downloading at once: the build puts each page's
// `modulepreload` links in a <template> (vite.config.ts), and only the one for
// the page being opened is put to use. A separate file rather than an inline
// script so the security policy can forbid inline scripts (deploy/headers.ts).
//
// The editor's own parameters always open the editor, at `/` as at `/studio`:
// `npm run thumbs`, shared links and the whole visual suite are links like
// `/?template=…` (src/dev/renderParams.ts). Nothing here signs in (D-177:
// "users do not need to login before they do anything on the app"): `/studio`,
// where the installed app opens, simply opens the studio, signed in or not.
// Signed out, `/` stays the landing page.
//
// The landing site's other pages (D-188), `/pricing` and `/order`, are drawn
// by the landing page's code and open for everyone, signed in or not: a
// person in the studio follows "See Pro plans" to the prices, not back into
// the studio. `/team` (D-190), a team owner's seats and invitations, opens the
// same way. `/admin`, the platform admin's console (D-189), opens the same
// way; its own code says "Not found" to anyone but an admin.
//
// The legal pages (D-194) open for everyone, signed in or not: a person who
// is signed in still needs to read the terms without being sent to the editor.
//
// D-204: the account's own pages open the same way: the profile, `/account`,
// and the team console's sections under `/team/`, so a link such as
// `/team/people` works. And the logo, or Home in the account menu, leaves a
// tab-only mark, `ms.home` (src/account/home.ts), so a signed-in person who
// asked for the home page sees it, signed in, rather than the studio. The
// mark goes when the studio opens at `/studio`.
//
// D-206: the Inbox, `/inbox`, opens the same way. D-202's Mentions lived in
// the account menu; an old `/mentions` link becomes the Inbox's mentions.
//
// D-219: the library of designs, `/designs`, opens the same way, signed in or
// not: signed out it lists this device's designs.
//
// D-213 (D-216): Home, `/home`, opens the same way, signed in or not. A
// signed-in visit to `/` now goes to Home, not the studio: the address
// becomes `/home`. The editor's own links still open the studio. The
// `ms.home` mark now means "the landing page on purpose": the site's links
// to its sections (`/#how` from the footer) leave it, so a signed-in person
// can still read them; opening Home or the studio clears it.
//
// D-231: Help, `/help`, opens the same way. An address this app does not
// have stays as it was typed and the site's code draws "Page not found"
// there (src/landing/NotFoundPage.tsx), signed in or not. It used to open
// the studio for someone signed in, which made a new design from a typing
// mistake, and to become `/` without a word for anyone else.
(function () {
  var EDITOR_PARAMS = ['template', 'scene', 'aspect', 'frozen', 'thumb', 'perf', 'duration'];
  var SIGNED_IN_MARK = 'ms.account';
  var SITE_PAGES = ['/home', '/designs', '/pricing', '/order', '/team', '/admin', '/account', '/inbox', '/help'];
  var SITE_SECTIONS = ['/team/'];
  var HOME_MARK = 'ms.home';
  var LEGAL_PATHS = ['/privacy', '/terms', '/cookies', '/refunds', '/accessibility'];
  var root = document.documentElement;
  var route = 'landing';
  // The address the page is shown at, after any move below.
  var shown = '';
  try {
    var path = location.pathname.replace(/\/+$/, '') || '/';
    var params = new URLSearchParams(location.search);
    var linked = EDITOR_PARAMS.some(function (name) { return params.has(name); });
    var signedIn = false;
    try {
      localStorage.removeItem('ms.session');
      signedIn = localStorage.getItem(SIGNED_IN_MARK) !== null;
    } catch (error) { signedIn = false; }
    var homeWanted = false;
    try {
      if (typeof sessionStorage !== 'undefined') {
        if (path === '/studio' || path === '/home') sessionStorage.removeItem(HOME_MARK);
        homeWanted = sessionStorage.getItem(HOME_MARK) !== null;
      }
    } catch (error) { homeWanted = false; }
    if (path === '/mentions') {
      path = '/inbox';
      history.replaceState(history.state, '', '/inbox?view=mentions' + location.hash);
    }
    var section = SITE_SECTIONS.some(function (prefix) {
      return path.indexOf(prefix) === 0 && /^[a-z/-]+$/.test(path);
    });

    if (path === '/studio') {
      route = 'studio';
    } else if (LEGAL_PATHS.indexOf(path) !== -1) {
      route = 'legal';
    } else if ((SITE_PAGES.indexOf(path) !== -1 || section) && !linked) {
      route = 'landing';
    } else if (signedIn && homeWanted && !linked && (path === '/' || path === '/index.html')) {
      route = 'landing';
    } else if (signedIn && !linked && (path === '/' || path === '/index.html')) {
      // Signed in, `/` is Home (D-213), in a browser and in the installed app.
      route = 'landing';
      shown = '/home';
      history.replaceState(history.state, '', '/home' + location.hash);
    } else if (linked) {
      route = 'studio';
      history.replaceState(history.state, '', '/studio' + location.search + location.hash);
    }
    // Anything else is the site's code: the landing page at `/`, and "Page
    // not found" at an address this app does not have, kept as typed (D-231).
    if (shown === '') shown = path;
  } catch (error) {
    route = 'landing';
  }
  root.dataset.route = route;

  var preload = document.getElementById(route + '-preload');
  if (preload && 'content' in preload) document.head.appendChild(preload.content.cloneNode(true));
  // The landing page's hero stills, its first screen's largest picture (D-236): fetched beside the code,
  // not once the page has drawn. Only on the landing page itself, never on the site's other pages.
  if (route === 'landing' && (shown === '/' || shown === '/index.html')) {
    var hero = document.getElementById('hero-preload');
    if (hero && 'content' in hero) document.head.appendChild(hero.content.cloneNode(true));
  }
})();
