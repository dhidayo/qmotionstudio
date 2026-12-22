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

- **Database:** D1 `qms-accounts-staging`. Migrations 0001 to 0990 are applied
  and listed in its `d1_migrations` table (0930 to 0990 on 22 December 2026,
  for the December release, D-232). To apply a new one, send the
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
- **Before accounts go live:**
  - merge `accounts-prep` into `main`;
  - company and bank details, the lawyer's review of the Terms and Refunds,
    ICO and NDPC registration, and the final domain;
  - Google sign-in's production redirect and Resend's sending domain on the
    final domain;
  - keep Access on the test version as it is; the live site simply has no
    Access app.
- **Owner's own tasks:** register stovida.com and stovida.app, the social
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
