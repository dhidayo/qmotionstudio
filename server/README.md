# The Worker: accounts and the app (D-187)

One Cloudflare Worker serves the built app from `dist/` and answers `/api/*`.
Only `/api/*` runs code (`run_worker_first` in `wrangler.jsonc`); every page
and file is served by Cloudflare's static assets, with the headers from
`dist/_headers`.

Accounts use Better Auth on D1: Google, a 6-digit code by email, and passkeys.
No passwords. Nothing here is deployed yet.

## Running it locally

First time only:

```sh
cp .dev.vars.example .dev.vars   # local secrets; git ignores .dev.vars
```

Then one of:

| Command | What it runs |
| --- | --- |
| `npm run dev:full` | `wrangler dev` on :8787 with a local D1, and Vite on :5173 with `/api` passed through to it. Use this to work on the app with real sign-in. |
| `npm run worker:dev` | `wrangler dev` alone on :8787, serving the last `vite build`. |
| `npm run db:migrate:local` | Applies `server/migrations` to the local D1 (the two commands above do this themselves). |
| `npm run e2e:accounts` | Builds the app, starts `wrangler dev` on an empty database, and runs `tests/accounts`. With `ACCOUNTS_PORT=8791` it uses that port instead of :8787. |

Plain `npm run dev` still works with no Worker: the studio runs signed out,
and the sign-in sheet says it cannot reach the account service.

Locally the sign-in emails are not sent. Read them at:

- `http://localhost:8787/api/dev/mailbox?to=you@example.test` (JSON, with the code)
- `http://localhost:8787/api/dev/mailbox/latest.html?to=you@example.test` (the email as it would look)

These routes exist only in the `dev` environment's build and answer only on
localhost. `admin@example.test` and `orders-admin@example.test` get the admin role (`ADMIN_EMAILS` in `.dev.vars`).

## The admin console (D-189)

`/admin`, for the addresses in `ADMIN_EMAILS` only, and only for a session
signed in with a passkey. To try it locally with `npm run dev:full`:

1. Open the studio, Sign in, and use `admin@example.test` with the code from
   the dev mailbox.
2. Open `/admin`. It asks for a passkey: Add a passkey on this device, and it
   signs you in with it. Chrome's DevTools can stand in for a phone or a
   security key (More tools, WebAuthn).
3. In Passkeys and recovery codes, add a second passkey and make your
   recovery codes.

Changes ask for the passkey again after 10 minutes. `POST /api/dev/age-session?minutes=11`
ages your session to try that without waiting.

## Orders by hand (D-190)

Until a payment gateway exists, `/order` saves an order as "awaiting payment"
with a reference such as `QMS-7K4P2`, and emails the buyer and every address
in `ADMIN_EMAILS`. The buyer pays by bank transfer; an admin finds the order in
the console's Orders section and marks it paid, which starts the plan. To try
it with `npm run dev:full`: order from `/pricing`, read both emails in the dev
mailbox, then mark the order paid at `/admin#orders`.

The bank details are the secret `PAYMENT_DETAILS`: JSON with an entry for each
of `GBP`, `CAD`, `NGN` and `USD`, each with `bankName`, `accountName`, either
`accountNumber` or `iban`, and either `sortCode` or `swift`. A currency with no
entry, or one still holding a `PLACEHOLDER_` value, is never shown: the buyer is
told the details follow by email within one working day, and the order page in
the console says so. Other currencies are paid in US dollars.

`POST /api/dev/daily-jobs?now=<ms>` runs the daily job as if it were that
time, to see the day-5 reminder, the day-8 expiry, the renewal reminders and
a plan ending.

## Teams (D-190, D-201)

The owner of a Team plan invites people by email; each seat is a full Pro
licence. Roles (`owner`, `admin`, `editor`, `viewer`) and what each may do are
one table, `src/orders/teamRoles.ts`, read by the page and checked again by
every route with `can()`. `teamContextOf(db, userId, now)` in
`orders/team.ts` says who someone is on a team: `{ ownerId, role, active,
endsAt }`, or null.

| Route | Who | What |
| --- | --- | --- |
| `GET /api/team` | signed in | `{ context, team, membership, domainSetup }`: the team for its owner and admins (the renewal date for the owner only), the membership for a member, the DNS record for the owner |
| `POST /api/team/invites` | owner, admin | `{ email, role }`; an admin gives editor or viewer only |
| `POST /api/team/invites/:id/revoke` | owner, admin | withdraw an invitation (an admin: not an admin's) |
| `POST /api/team/members/:id/remove` | owner, admin | back to their own kept plan if in date, or Free; an admin cannot remove the owner or an admin |
| `POST /api/team/members/:id/role` | owner, admin | `{ role }`; only the owner makes or unmakes admins |
| `POST /api/team/leave` | a member | refused while the company domain lock holds them; the owner is emailed |
| `POST /api/team/domain/claim` | owner | the domain of the owner's own address; never a public provider's |
| `POST /api/team/domain/verify` | owner | looks up `_<name>-verify.<domain>` TXT through DNS over HTTPS (`cloudflare-dns.com`); ten an hour |
| `POST /api/team/domain/lock` | owner | `{ lock }`: keep members on the domain from leaving; needs it verified |
| `POST /api/team/domain/remove` | owner | give the domain up |
| `GET /api/team/invite?token=…`, `POST /api/team/accept` | anyone, signed in | what an invitation is for; take it up |

Locally, `POST /api/dev/team-plan?seats=5&days=30` gives the signed-in account
a Team plan of its own, and `POST /api/dev/team-domain-verified` marks its
claimed domain proved, so the browser tests need neither an order nor DNS.

## Team designs and comments (D-202)

A team member who may edit shares one of their own cloud projects with their
team; it stays in their space (their rows, their R2 media, their allowance)
and `team_design` records the share. The rest of the team reaches it under
`/api/cloud/team/:owner/:project…`, which runs the same project, version and
media routes against the sharer's space once `teamSpace()` in `cloud/team.ts`
has checked that the design is shared with the caller's team and what their
role allows (`can()`): reading for everyone on the team, saving, restoring and
adding media for the owner, admins and editors while the licence is in date.
A viewer's save is refused with `VIEW_ONLY`; any save after the licence ends
with `TEAM_ENDED`. Each version records who saved it (`cloud_version.saved_by`).
Migration `0700_team_designs.sql`.

| Route | Who | What |
| --- | --- | --- |
| `POST /api/cloud/projects/:id/share` | the project's owner, if they may edit team designs | share it with their team |
| `DELETE /api/cloud/projects/:id/share` (or under `/team/:owner/:id`) | the sharer, the team owner, admins | stop sharing; the sharer keeps it |
| `GET /api/cloud/team` | signed in | `{ team, designs }`: the caller's role and the designs shared with their team, each with its open threads and `unread`: the caller's unread mentions on it, plus unread comments by others when the caller shared it (D-214) |
| `GET /api/cloud/mentions` | signed in | the latest mentions of the caller, and how many are unread |
| `GET, PUT /api/cloud/team/:owner/:id` | the team; saving: owner, admin, editor | read a team design (`?version=n`), save it with the version last seen |
| `GET …/versions`, `POST …/versions/:v/restore` | the team; restoring: owner, admin, editor | its versions, with who saved each |
| `HEAD, GET, PUT …/media/:hash`, `…/uploads…` | the team; adding: owner, admin, editor | its media, in the sharer's space |
| `GET, POST …/comments` | the team, on a shared design only | the comments; `{ body, parentId?, sceneIndex, timeMs }` adds one (plain text, up to 2,000 characters, 30 in ten minutes) |
| `PATCH, DELETE …/comments/:id` | change: the author; delete: the author, owner, admins | edit or delete a comment |
| `POST …/comments/:id/resolve`, `…/reopen` | the author, owner, admins, editors | resolve or reopen a thread |
| `POST …/comments/read` | the team | `{ ids }`: mark the caller's mentions in them read |

A mention is `<@userId>` in the body, of someone on the design's team only,
and is kept in `design_comment_mention`. Each person mentioned gets one email
per comment at most, and none while an earlier mention on the same design
from the last ten minutes is still unread. Leaving or removal ends access to
others' designs and stops sharing the person's own.

## Folders (D-224)

`cloud/folders.ts` and `cloud/folderRoutes.ts`, mounted before `cloud/`.
"My folders" (`space` `personal`, keyed by the account) hold the person's own
designs saved to their account; "Team folders" (`team`, keyed by the team's
owner) hold designs shared with the team. One level deep. A design is in at
most one folder of each kind (`design_folder_item`'s key). Migration
`0950_folders.sql`. Every route takes the user from the session and asks
afresh whether they are on the team (`teamContextOf`); a folder that is not
theirs or their team's is 404. Changes need one of our origins and a JSON
body of at most 4 KB, and count against cloud save's write limit. Listing
checks every filing again: a personal one only while the design is in the
account, a team one only while the design is shared with that team by
someone still on it. Deleting a design or an account, stopping sharing, and
leaving or removal take the design out of the folders concerned.

| Route | Who | What |
| --- | --- | --- |
| `GET /api/folders` | signed in | `{ me, personal: { folders, items }, team }`: `team` is null off a team, else its name, people, the caller's role, `canManage`, `canFile`, folders and items |
| `POST /api/folders` | personal: signed in; team: owner, admins on an active team | `{ space, name }`: a name of 1 to 60 characters, cleaned; 409 `NAME_TAKEN` for a name already there (any case), 409 `TOO_MANY` past 200; team ones audited `team.folder.created` |
| `PATCH /api/folders/:id` | as above | `{ name }`: rename; audited `team.folder.renamed` for a team one |
| `DELETE /api/folders/:id` | as above | deletes it; its designs go back to No folder; audited `team.folder.deleted` |
| `PUT /api/folders/items` | personal: the design's owner; team: owner, admins, editors, and the sharer | `{ space, ownerId, projectId, folderId \| null, share? }`: file a design or take it out. The caller's own unshared design goes into a Team folder only with `share: true` (409 `NEEDS_SHARE` otherwise), which shares it as Share does (audited `team.design.shared`) |

## Team messages (D-206)

`messages/routes.ts` and `messages/store.ts`, mounted before `orders/` (which
owns the rest of `/api/team`). A team has one team chat and a direct
conversation for each pair of people on it, kept in `team_conversation`
(`kind` `team` or `direct`), and named groups (`group`, D-211) that the
owner and admins make for some of the team.
Every route takes the user from the session and asks afresh, on every call,
whether they are on an active team (`teamContextOf`), so leaving, removal or
the licence ending closes everything at once. A direct conversation is
reachable by its two members only: the owner, admins and platform admins
get the same 404 as a stranger. Changes need one of our origins and a JSON
body; bodies are capped at 32 KB (413). Sending is limited to 60 in ten
minutes (`API_LIMITS.message`), reads and other changes by
`messageRead` and `messageWrite`; managing groups by the team-change limit
(`API_LIMITS.team`). Migrations `0800_team_messages.sql` and
`0900_team_groups.sql` (a group's `archived_at`, and `event` for a group's
own lines such as "Ada added themselves to the group"), and
`0920_inbox_item_read.sql` (`design_comment_read`, a comment on the caller's
design marked read on its own, D-214).

| Route | Who | What |
| --- | --- | --- |
| `GET /api/team/messages/conversations` | on an active team | the team chat and the caller's direct conversations with unread counts, the team's people, and the email setting |
| `POST …/conversations/direct` | on an active team | `{ userId }` of someone on the same team: finds or starts the one conversation of the pair (404 `NOT_ON_TEAM` otherwise) |
| `GET …/conversations/:id/messages` | its members | 30 messages, newest first; `?before=ms&beforeId=id` for the page before |
| `POST …/conversations/:id/messages` | its members | `{ body }`: plain text, 1 to 4,000 characters after control characters other than new lines are removed; mentions `<@id>` of people in the conversation only. 403 `CONVERSATION_CLOSED` when the other person has left |
| `PATCH …/messages/:message` | its author | `{ body }`: edit; marked "edited", no new emails |
| `DELETE …/messages/:message` | its author; in the team chat also the owner and admins | leaves "Message deleted"; a moderator's delete is audited as `team.message.moderated`, without the words |
| `POST …/conversations/:id/read` | its members | `{ upTo }`: read up to that time |
| `POST …/conversations/:id/leave` | a group's people | no body: the caller leaves the group themselves (D-227), and its people see "Ada left the group"; 400 `NOT_A_GROUP` for the team chat or a direct conversation; audited `team.group.left`; the team-change rate limit |
| `GET /api/team/messages/inbox` | on an active team | mentions of the caller in messages and design comments, and comments on designs they shared |
| `POST …/inbox/read` | on an active team | marks them read |
| `POST …/inbox/read-one` | on an active team | `{ kind, id }`: marks one of them read (D-214); "not found" for an item that is not the caller's |
| `GET /api/team/messages/unread` | signed in | `{ total, messages, mentions }` for the badge; zeros off a team |
| `PUT /api/team/messages/settings` | signed in | `{ emails }`: unread-message emails on or off |
| `GET /api/team/messages/groups` | the owner and admins | every group on the team with its name and people (`member` says whether the caller is in it); never its messages |
| `POST …/groups` | the owner and admins | `{ name, memberIds }`: a name of 1 to 60 characters and at least one person on the team; audited `team.group.created` |
| `PATCH …/groups/:id` | the owner and admins | `{ name?, memberIds? }`: rename or change its people, each change written in the group as a line; audited `team.group.renamed`, `team.group.members-changed`, and `team.group.self-added` when the caller adds themselves |
| `DELETE …/groups/:id` | the owner and admins | deletes the group with its messages, mentions and read markers; audited `team.group.archived` |

A group is read and written through `/conversations/:id/…` like any other,
by its people only: everyone else, the owner and admins who manage it
included, gets 404 for every read, write, read marker and poll, and cannot
be mentioned in it. Leaving or being removed from the team takes someone out
of every group (`leaveTeam`); someone can also leave one group themselves.

Emails go out when a message is sent: to the other person in a direct
conversation, and to the people mentioned in the team chat or a group. None to someone
who has turned them off, who read the conversation in the last 30 seconds,
or who was emailed about the same conversation in the last ten minutes
(`notified_at`). Deleting an account removes the person's read markers,
setting and mentions, and empties their messages, which then show as from
"Deleted account".

## The profile (D-204)

`account/routes.ts`. Every route takes the user from the session, never from
the request; changes need one of our origins; each has a rate limit
(`API_LIMITS.profile`, `API_LIMITS.avatarRead`). Pictures live in R2 (`MEDIA`)
at `avatars/<userId>/<32 hex>.<webp|png|jpg>`, with their type, and the
user's `image` field holds the address below. The old object is deleted on
replace, on removal and when the account is deleted (`auth.ts`).

| Route | Who | What |
| --- | --- | --- |
| `PATCH /api/account/profile` | signed in | `{ name }` only: 1 to 80 characters, trimmed, no control characters (400 `INVALID_NAME`); body at most 4 KB (413). The email never changes |
| `PUT /api/account/avatar` | signed in | the picture's bytes, `Content-Type` WebP, PNG or JPEG (415 otherwise), matching its first bytes (400 `NOT_AN_IMAGE`), at most 512 KB (413) |
| `DELETE /api/account/avatar` | signed in | removes the picture; the initials show again |
| `GET /api/account/avatar/:userId/:file` | the person, their teammates, admins | the current picture, with its stored type, `nosniff` and a year's private cache; 404 to anyone else and for an old one |

## Posting to social media (D-226), switched off

`social/`. Every `/api/social` address is 404 until `SOCIAL_POSTING` is `on`,
`SOCIAL_TOKEN_KEY` is set, a platform has both its keys and `SOCIAL_TESTERS`
names who may use it (addresses, or exactly `*` for everyone; unset or empty
is off, D-232). One connector a
platform in `social/connectors/`, none yet tried against the live APIs.
Tokens are sealed with AES-GCM; files to post live in R2 under `social/` for
an hour unused and a day at most. Migration `0970_social_accounts.sql`. The
owner's steps and the keys: `docs/social-posting.md`.

| Route | Who | What |
| --- | --- | --- |
| `GET /api/social/status` | signed in | `{ on, platforms }` |
| `GET /api/social/accounts` | signed in | the person's connected accounts: names only |
| `POST /api/social/connect/:platform` | signed in | `{ url }` to the platform, with state (and PKCE where taken) |
| `GET /api/social/callback/:platform` | signed in, same session | back from the platform; redirects to `/account?social=…` |
| `DELETE /api/social/accounts/:id` | its owner | withdraw access where possible, delete the tokens |
| `POST /api/social/media`, `PUT …/:id/parts/:n`, `POST …/:id/complete`, `DELETE …/:id` | its owner | send an exported file in 8 MB parts |
| `GET /api/social/media/:id/file?e=&s=` | anyone with the signed address | the file, for two hours, for a platform to fetch |
| `POST /api/social/posts`, `GET …/:id` | its owner | post a file to up to six accounts; how each is going |

## Subtitles (D-239): on for the test version, off on the live site

`ai/subtitles.ts`, `ai/transcriber.ts`. The words said in a video design,
written out by Cloudflare's Workers AI (`@cf/openai/whisper-large-v3-turbo`)
through the **`AI` binding** in `wrangler.jsonc`, named for the live Worker and
again under `env.staging` (an environment does not inherit bindings). There is
no key. The `dev` environment has no binding: a local run, and the browser
tests, see subtitles as off. Off unless `CAPTIONS_ENABLED` is `"1"` and the
binding exists; while off, status says `{ enabled: false }` and the studio shows
nothing of it, though subtitles already in a design are still drawn and exported.

The owner approved the privacy and terms wording on 26 December 2026 (D-245);
it is published in `src/legal/content/privacy.tsx` and `terms.tsx`. The test
version (`env.staging`) now has `CAPTIONS_ENABLED` and `AI_DESIGN_ENABLED` set
to `"1"`. Subtitles need no key and work there at once. Describe your design,
Change it by asking and Write a caption also need the `ANTHROPIC_API_KEY`
secret on `qms-accounts-staging`, which is not added yet: until it is, AI status
says `{ enabled: false }` and the studio hides them. The live Worker keeps both
switches at `"0"` until the lawyer review and launch.

The studio sends one clip's sound as 16-bit mono WAV at 16 kHz, at most two
minutes a request (ten minutes in all). Each request takes one AI credit a
started minute (`AI_CREDIT_COSTS.subtitles`, from the same monthly pool as AI
design), given back when the service fails. When Workers AI is full, rate
limited or the Free plan's daily allowance is spent (it resets at 00:00 UTC),
the answer is `503 SUBTITLES_BUSY`, "try again later", with the credits given
back. The sound and the words are not stored or logged.

| Route | Who | What |
| --- | --- | --- |
| `GET /api/ai/subtitles/status` | anyone | `{ enabled }`, and signed in `{ signedIn, perMinute, credits }` |
| `POST /api/ai/subtitles?language=` | signed in, from the studio | `audio/wav` body; `{ segments, language, credits }` |

## Files

| File | What it does |
| --- | --- |
| `index.ts` | The Worker's entry: `/api/*` to `app.ts`, everything else to the static assets. |
| `app.ts` | The API: an allowlist of Better Auth routes, the guards on "send me a code", the admin routes, the dev mailbox. |
| `auth.ts` | Better Auth's options: email OTP, passkey, Google, admin plugin, sessions, cookies, rate limits. |
| `config.ts` | Reads and checks the environment; refuses to start production with test keys or placeholders. |
| `admin.ts`, `audit.ts` | The admin role from `ADMIN_EMAILS`, `requireAdmin` (passkey sessions only), and the audit log. |
| `adminApi.ts`, `adminData.ts` | The console's API at `/api/admin/*`: the guard, the routes, and their D1 queries. |
| `adminSecurity.ts`, `adminRecovery.ts` | The sign-in method on each session, admins' passkeys, recovery codes and their emails. |
| `account/` | The profile's routes (D-204): the name, and the picture in R2. |
| `messages/` | Team messages (D-206): the team chat, direct conversations, the Inbox and their emails. |
| `rateLimit.ts` | Limits per caller for the plans and admin routes, kept in D1. |
| `plans/` | Plans, prices, trials and the daily job (D-188), mounted in `app.ts` and run from the cron in `index.ts`. |
| `orders/`, `adminOrders.ts` | Orders, payment details, their emails, team seats and invitations, and their daily job (D-190); the console's order routes. |
| `turnstile.ts`, `limits.ts` | Cloudflare Turnstile, and the per-address limit on codes. |
| `email/` | The sign-in email, and sending it (Resend in production, the dev mailbox locally). |
| `migrations/` | D1's tables, as SQL. `0001_auth.sql` comes from `npx tsx server/scripts/schema.ts`. |
| `test/` | An in-memory D1 over `node:sqlite`, so `vitest` runs Better Auth on its real D1 path. |

## The live site (D-233)

The top level of `wrangler.jsonc` is the live Worker `stovida`, served only at
stovida.com. Its D1 database `stovida` and R2 bucket `stovida-media` exist (in
Western Europe), with migrations 0001 to 1020 applied and recorded in
`d1_migrations` (1000 to 1020 on 25 December 2026). A new migration is applied to the live database the same way
as on the test version (see the handover notes), before the code that needs it.
Its tables and indexes match the test database's.

Still needed before the first deploy, once stovida.com is in Cloudflare:

- a Workers Builds trigger for `stovida`, deploying with `npx wrangler deploy`,
  and the build variables `NODE_VERSION` (22) and `VITE_TURNSTILE_SITE_KEY`
  (a Turnstile widget that lists stovida.com);
- Google sign-in's redirect `https://stovida.com/api/auth/callback/google` and
  Resend's sending domain, the `send` subdomain of the live domain (the
  address in `EMAIL_FROM`);
- the secrets, set in Cloudflare and never written in the repository:
  `BETTER_AUTH_SECRET`, `TURNSTILE_SECRET_KEY`, `ADMIN_EMAILS`,
  `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`, and
  `PAYMENT_DETAILS` for orders (above).
