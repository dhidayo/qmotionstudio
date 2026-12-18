# Handover: Cloudflare preview (10 December 2026)

> **Out of date.** See `2026-12-18-accounts-and-teams.md` for where things
> stand now. The product name has since been chosen (Stovida, D-197 and
> D-198), so the "Product name" section below is history.

Written for the next session. The previous session became too long for the
owner's Cloudflare token to be saved from it.

## Where things stand

- Live (`main` and `main-8xpawc`): D-191, D-194 and D-193 (phone checks,
  commit dbe4525), then a labels commit.
- `accounts-prep` (pushed, not live): D-187 to D-190 plus a merge of the live
  work up to D-194. Before it goes live it needs: main merged in (for D-193),
  the `ui-close` class on the accounts sign-in sheet's Close button, the
  landing wording "We are working on accounts" updated, and the Terms and
  Refunds clauses that begin "When paid plans are offered" reviewed.
- The owner reports that /terms and the other legal pages open the home page
  on the current live host. The pages work in tests and in the built `dist/`
  (which ships `_redirects` with a 200 rewrite for each legal path). The
  likely cause is the visitor's old service worker (registerType `prompt`,
  `skipWaiting: false`) still running the older `route-boot.js`, which sent
  unknown paths to `/`. Check in a private window on the preview.

## Update, later on 10 December

- The live site is already on Cloudflare Pages: project `qmotionstudio`,
  connected to GitHub, building `main` with `npm run build` into `dist`,
  at qmotionstudio.pages.dev and qmotion.mariemaxsolutions.com. Every push
  to `main` deploys; every other branch gets a preview at
  `<branch>.qmotionstudio.pages.dev`. The API token is saved on the
  environment and works (use a dummy Bearer value; the proxy adds the real
  one). `wrangler pages deploy` does not work here, because the proxy
  replaces the upload JWT; deploy by pushing instead. Do not run wrangler
  commands that auto-configure: they rewrite package.json and vite.config.ts.
- Fixed and live (a19d21b): `/studio` and the legal pages were 308-redirected
  to `/` because `_redirects` rewrote to `/index.html`. Rewrites now point at
  `/`. When main is merged into `accounts-prep`, its `/pricing` and `/order`
  rules in deploy/headers.ts must point at `/` too.

## Accounts test version (D-192), set up on 10 December

- Worker `qms-accounts-staging`, built by Workers Builds from `accounts-prep`
  (`npm run build`, then `npx wrangler deploy --env staging`), at
  qms-staging.cloudpointsystems.com.ng. D1 `qms-accounts-staging`
  (0786c1bb-...), migrations 0001 to 0400 applied. Sender
  sign-in@send.cloudpointsystems.com.ng (Resend domain verified).
- All six Worker secrets are set (auth key, Turnstile, admin email, Resend,
  Google ID and secret). Turnstile widget `qms-staging`, site key
  0x4AAAAAAGpgK2LUl822iaIS (a build variable).
- Cloudflare Access apps `qms-previews` (*.qmotionstudio.pages.dev) and
  `qms-accounts-staging` allow only the owner's account email. The token has
  no Service Tokens permission, so automated tests cannot pass the lock yet.
- Workers Builds' first run (on main) auto-generated a plain config; the
  production branch is now accounts-prep.

## Next job (superseded): private Cloudflare Pages preview

1. The owner adds the API token in the environment's settings (Network
   secrets, host `api.cloudflare.com`, header Authorization, prefix Bearer).
   Wrangler needs a dummy `CLOUDFLARE_API_TOKEN` value; the proxy puts the
   real one in. Cloudflare account ID: `24b234505c2650ac91c2473baa9213c7`.
2. Build the live branch (`npx vite build`) and deploy `dist/` with
   `npx wrangler pages deploy dist --project-name <neutral name>` (wrangler
   4.173 is installed). Use a plain project name that is not a brand, such as
   `qms-preview`, because the product name is not final.
3. Check `/`, `/studio`, `/terms`, `/privacy`, `/cookies`, `/refunds` and
   `/accessibility` on the preview address, then send the owner the link.
4. Offer Cloudflare Access (free Zero Trust plan) so only approved emails can
   open the preview. The owner's email goes only into Access settings, never
   into the repository.
5. Later: a second preview for `accounts-prep` (Worker, D1, Resend, Google
   sign-in), then the domain once the name is chosen (D-192).

## Product name (not decided)

- The owner wants a .com and is open to a new logo. Only a few places in the
  code hold the name, so renaming later is cheap.
- Noted: Expresio (expresio.com taken, expresio.app free).
- Compound shortlist sent earlier: Reelbloom, Framebloom, Glowreel,
  Pocketreel, Reelmint, Honeyframe, Sunreel, Momentloop, Storygrove,
  Petalreel, Reelsmith, Swayframe, Brightframe. Top three: Honeyframe,
  Sunreel, Momentloop.
- New "expressive" list, not yet screened: Emotiva, Expressly, Moodcast,
  Feelframe, Vivacio, Gesturo, Spirelo, Emovio, Voxframe, Flairly, Showvie,
  Heartreel.
- Waiting on the owner's list of free .coms, then screen for trademarks and
  existing apps (UKIPO, CIPO, USPTO, Nigeria) and give a final top three.

## Working rules (unchanged)

Ask before new work packages; at most two workstreams; screenshots before
publishing visual work; British English; no model names in commits; commit
trailers as before; run `graphify update .` after code changes.
