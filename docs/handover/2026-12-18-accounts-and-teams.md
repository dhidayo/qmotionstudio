# Handover: accounts and teams on the test version (18 December 2026)

Written for the next session. It replaces the "where things stand" parts of
`2026-12-10-cloudflare-preview.md`, which is kept for its history.

## Where things stand

- **Live site** (`main` and `main-8xpawc`, Cloudflare Pages project
  `qmotionstudio`, at qmotionstudio.pages.dev and
  qmotion.mariemaxsolutions.com): up to D-200 (commit d01d1a5). Accounts,
  plans, teams and messages are not live yet.
- **Accounts test version**: Worker `qms-accounts-staging`, built by Workers
  Builds from `accounts-prep`, at qms-staging.cloudpointsystems.com.ng. It
  carries everything up to D-207:
  - D-201 team roles and administration, D-202 team designs and comments,
    D-203 the viewer editing lock;
  - D-204 the shared account menu, profile page (name and picture) and team
    console;
  - D-205 updates that reach every device by themselves, Share and Comments
    in the studio, People for members, the email typo check, the name step,
    and the fix for the blank page after "Send a new code";
  - D-206 team chat, direct messages and the Inbox;
  - D-207 the unused capability seam removed and D-009 revisited.
- **Branches:** `accounts-prep`, `cloud-save` and `team-fixes` point at the
  same commit. The feature branches `account-nav` (D-204), `team-fixes`
  (D-205), `team-messages` (D-206) and `claude/determined-hopper-hlfi6h`
  (D-207) are all included in it.

## The test version's services

- **Database:** D1 `qms-accounts-staging`. Migrations 0001 to 1020 are applied
  and listed in its `d1_migrations` table (0930 to 0990 on 22 December 2026,
  for the December release, D-232; 1000 on 23 December 2026, D-234; 1010 and
  1020 on 24 December 2026, D-235). To apply a new one, send the
  migration file to the D1 query API
  (`/accounts/<account>/d1/database/<id>/query`), then record it with
  `INSERT INTO d1_migrations (name) VALUES ('<file>')`. Apply it before the
  code that needs it is deployed.
- **Files:** R2 bucket `qms-media-staging`, bound as `MEDIA` (cloud save,
  team designs and profile pictures under `avatars/<user id>/`).
- **Request logs:** Workers observability is on (`wrangler.jsonc`, staging
  environment), so a request that never reached the Worker can be told apart
  from one that failed inside it.
- **Secrets:** all set on the Worker; never print them. The platform admin is
  the secret `ADMIN_EMAILS`, never written in code, tests or commits. Tests
  use `@example.test` addresses only.
- **Deploying:** push to `accounts-prep`. Do not run `wrangler deploy` or any
  wrangler command that auto-configures. Check the build with the Workers
  Builds API and the version's bindings with the scripts API (a dummy Bearer
  value; the proxy adds the real token).

## Cloudflare Access on the test version

- Access app `qms-accounts-staging`, policy "Owner and testers". Only
  addresses on its include list can get the one-time code. **Each new tester's
  address must be added** to that policy, otherwise Access shows its code
  screen but never sends a code. The addresses live only in Access, never in
  the repository.
- The live site will not have Access: there, an invitation link goes straight
  to Stovida's own sign-in.
- The token has no Service Tokens permission, so automated tests still cannot
  pass the lock. Giving the token that permission, or the owner creating a
  service token, would let a session test the test version directly.

## Updates on people's devices (D-205)

The service worker now updates itself: pages check on load, when the tab is
shown again, when the browser is back online and every 30 minutes. Site pages
reload into the new version at once (unless a form has unsaved typing); the
studio waits until the project is saved and nothing is being edited or
exported. A device still on the old "prompt" worker moves over on its next
visit. If someone still sees an old version, ask them to open the site once
and reload.

## Still to do

- **Owner's testing** of D-204 to D-206 on the test version (sign-in in a
  private window, the Inbox, Share and Comments, People). If sign-in fails
  again, ask for the time and read the Worker's request logs.
- **D-234 (23 December 2026):** Video first, a design picked at random for
  each new design, no empty designs from Home, Move to Bin on Home's cards, a
  compact Inbox, and files on messages and comments. Approved by the owner
  and published to the test version on 23 December 2026, with the approved
  privacy wording for comments and attached files. Migration
  `1000_attachments.sql` is applied to the test and live databases.
- **Performance and security pass (D-235):** fewer database trips, 13 new
  indexes, a cached price list, lazy pictures, instant clicks, capped request
  bodies, a lockout after 10 wrong sign-in codes in a day, and the session
  token kept out of every answer. Approved by the owner and published to the
  test version on 24 December 2026. Migrations `1010_indexes.sql` and
  `1020_sign_in_lockout.sql` are applied to the test and live databases. Browser tests seed `ms.opener` = `plain`
  (development server only) so the studio opens the same design every time.
- **Five features (D-236 to D-240, 26 December 2026):** the speed pass, Use in design, Change it by asking, subtitles and voice-over, built side by side and merged. Approved by the owner and published to the test version on 26 December 2026. Subtitles (`CAPTIONS_ENABLED`) and the AI features (`AI_DESIGN_ENABLED`) are off until the owner approves `docs/ai-privacy-draft.md`. Subtitles use the Workers AI binding `AI`; the site now allows the microphone for itself (`microphone=(self)`) for voice-over. No database changes.
- **Four more features (D-241 to D-244, 26 December 2026):** Describe your design on Home, the admin AI page (per-feature switches and credit settings, stored in `admin_setting`), word-by-word subtitles, the voice-over headphones switch and Add to a design from the Inbox. Two storage-policy lines approved by the owner. Published to the test version on 26 December 2026. No database changes.
- **AI wording approved (D-245, 26 December 2026):** the owner approved `docs/ai-privacy-draft.md`; it is published in the privacy policy (sections `ai-features` and `subtitles`, with Anthropic and Cloudflare Workers AI listed as processors) and the terms (section `ai`). AI is on for the test version only (`AI_DESIGN_ENABLED` and `CAPTIONS_ENABLED` "1" under `env.staging`). Subtitles work there with no key. Describe your design, Change it by asking and Write a caption still need the `ANTHROPIC_API_KEY` Worker secret on `qms-accounts-staging` (not yet added); until then they stay hidden. The live site stays off until the lawyer review and launch. The owner also approved the provisional defaults: the yellow word highlight (D-243), Add to a design listing 8 designs (D-244) and all admin AI switches starting on (D-242).
- **The live release (D-233):** the plan is the Claude Doc "Stovida live
  release plan" (https://claude.ai/artifact/NtW9akHiJUBnEidTCzMVeM); the owner
  settled its seven decisions on 22 December 2026. Live address stovida.com;
  the old address keeps today's site, frozen on `legacy-site`, with a banner,
  for 90 days; a rehearsal behind Access; a two-week quiet launch; target the
  week of 11 January 2027.
  - Done: live D1 `stovida` (id in `wrangler.jsonc`) and R2 `stovida-media`,
    both in Western Europe; migrations 0001 to 1020 applied and recorded the
    same way as on the test version (1000 to 1020 on 25 December 2026), so
    its tables and indexes match the test database's; the top level of `wrangler.jsonc` is the
    live Worker `stovida`.
  - Waiting on the owner: stovida.com in Cloudflare, company and bank details,
    the lawyer's review of the Terms, Refunds and Privacy pages, ICO
    registration (and NDPC if the lawyer says so), Google sign-in's redirect
    `https://stovida.com/api/auth/callback/google`, Resend's sending domain
    `send.stovida.com`, and the live Worker's keys.
  - Then: the Workers Builds trigger for `stovida`, a Turnstile widget for
    stovida.com, `BRAND.siteUrl` and `BRAND.domain` in `src/brand.ts` set to
    stovida.com, the Access lock, the rehearsal. Move the Pages project to
    `legacy-site` before anything merges into `main`.
  - Day 90: before the old address forwards, give the old site a last update
    whose service worker removes itself, and leave `/sw.js` out of the
    redirect (D-233 explains why). Built and tested on branch `legacy-final`;
    the banner itself is on `legacy-site`. Neither is published. Both were
    checked on private Pages previews on 23 December (previews are on for
    those two branches only, behind the owner-only Access app).
  - Keep Access on the test version as it is.
- **Owner's own tasks:** register stovida.com (stovida.app later), the social
  handles, the Nigerian trademark search, UK classes 9 and 42 (and possibly
  41), and check the SOLVIDA goods list.
- **Later work, each to be agreed first:**
  - showing Google account pictures (needs a change to the cookie policy,
    which promises no images from other companies);
  - groups in team messaging (the tables already allow a `group` kind);
  - automatic captions (Phase 2);
  - logo experiments;
  - remaking the macOS loading-frame reference pictures (needs a Mac).

## Working rules (unchanged)

Ask before new work packages; screenshots before publishing visual work;
British English; no model names in commits; commit trailers as before; run
`graphify update .` after code changes and never commit
`graphify-out/.graphify_labels.json` if it shrinks or empties.
