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
| `npm run e2e:accounts` | Builds the app, starts `wrangler dev` on an empty database, and runs `tests/accounts`. |

Plain `npm run dev` still works with no Worker: the studio runs signed out,
and the sign-in sheet says it cannot reach the account service.

Locally the sign-in emails are not sent. Read them at:

- `http://localhost:8787/api/dev/mailbox?to=you@example.test` (JSON, with the code)
- `http://localhost:8787/api/dev/mailbox/latest.html?to=you@example.test` (the email as it would look)

These routes exist only in the `dev` environment's build and answer only on
localhost. `admin@example.test` gets the admin role (`ADMIN_EMAILS` in `.dev.vars`).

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
| `rateLimit.ts` | Limits per caller for the plans and admin routes, kept in D1. |
| `plans/` | Plans, prices, trials and the daily job (D-188), mounted in `app.ts` and run from the cron in `index.ts`. |
| `turnstile.ts`, `limits.ts` | Cloudflare Turnstile, and the per-address limit on codes. |
| `email/` | The sign-in email, and sending it (Resend in production, the dev mailbox locally). |
| `migrations/` | D1's tables, as SQL. `0001_auth.sql` comes from `npx tsx server/scripts/schema.ts`. |
| `test/` | An in-memory D1 over `node:sqlite`, so `vitest` runs Better Auth on its real D1 path. |

## Before it can be deployed (D-188 onwards)

The owner's accounts are needed: a Cloudflare D1 database (its id goes in
`wrangler.jsonc`), a Google Cloud OAuth client, a Resend sender domain, a
Turnstile site key (`VITE_TURNSTILE_SITE_KEY` at build time) and its secret.
Secrets are set with `wrangler secret put NAME`, never written in the repository:
`BETTER_AUTH_SECRET`, `TURNSTILE_SECRET_KEY`, `ADMIN_EMAILS`,
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`.
