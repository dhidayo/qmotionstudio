# Plans, prices and the Pro trial (D-188)

Framework-free TypeScript for the accounts Worker (D-187) to mount. Nothing here reads cookies, wrangler
settings or Better Auth: the Worker passes in its D1 binding, its `fetch`, the time and the signed-in account.

- `src/plans/catalogue.ts`: the default prices (US cents a month) and the price maths. Shared by page and server.
- `src/plans/limits.ts`: each plan's limits and storage, one source for the studio and the server.
- `src/plans/currency.ts`: currencies, conversion, rounding and the 24-hour quote.
- `src/plans/trial.ts`: the trial's rules (one per account and email, day-5 reminder, back to Free, 5 GB, 30-day grace).
- `server/plans/`: D1 storage for price overrides, exchange rates and trials; the API; the daily job.
- `server/migrations/0100_plans_and_trials.sql`: the tables `plan_price_override`, `exchange_rates`, `plan_trial`.

## Joining it to the Worker

1. **Mount the API** in `server/app.ts`, before the final 404, after the session is read:

   ```ts
   import { handlePlansApi } from './plans';
   import { effectivePlan } from '../src/entitlements/plan';

   const session = await made.auth.api.getSession({ headers: request.headers });
   const account = session ? {
     id: session.user.id,
     email: session.user.email,
     paidPlan: effectivePlan(session.user.plan, session.user.planEndsAt, Date.now()),
   } : null;
   const plans = await handlePlansApi(request, { db: env.DB, now: Date.now(), fetch, account });
   if (plans) return finish(plans);
   ```

   Routes: `GET /api/plans`, `GET` and `POST /api/plans/trial`, `POST /api/plans/quote`. Paths are in
   `src/plans/api.ts` (`PLANS_API`). `/api/plans` can be read signed out.

2. **Run the daily job** from the Worker's `scheduled` handler, with a cron trigger once a day in wrangler
   (for example `"triggers": { "crons": ["17 6 * * *"] }`):

   ```ts
   import { runDailyPlanJobs } from './plans';
   async scheduled(_event, env, ctx) {
     ctx.waitUntil(runDailyPlanJobs(env.DB, {
       fetch, now: Date.now(), appUrl: env.APP_URL,
       sendEmail: async (userId, email) => { /* look up the address, send with the existing EmailSender */ },
       storedBytes: async () => 0, // until cloud storage exists
     }));
   }
   ```

   It fetches the rates, sends each trial's day-5 email once, and records ended trials and their storage.
   No job is needed for a trial to end: the plan is worked out from its end time.

3. **Entitlements read the trial and the limits from here** (`src/entitlements/index.ts`):
   - the plan: `planWithTrial(effectivePlan(user.plan, user.planEndsAt, now), trial, now)` from
     `src/plans/trial.ts`, where `trial` is `{ startedAt, endsAt }` from `GET /api/plans/trial`
     (or add it to the session payload);
   - the limits: `getLimits(tier, mode)` becomes `limitsFor(plan, mode)` from `src/plans/limits.ts`
     (`src/plans/limits.test.ts` holds the two equal until then);
   - storage: `storageAccess(...)` in `src/plans/trial.ts` once cloud storage exists.

4. **The studio's day-5 notice**: after sign-in, call `refreshTrialStatus()` from `src/plans/trialNotice.ts`;
   on sign-out, `setTrialStatus(null)`. `src/ui/plans/TrialReminder.tsx` (mounted in AppShell) does the rest.

5. **Sign-in before a trial**: the pricing page calls `isSignedIn()` and `requestSignIn()` from
   `src/entry/session.ts`. Replacing those with the real account flow is all it needs.

## For the admin console (D-189)

- Prices: `setPriceOverride(db, key, value, adminId, now)` and `clearPriceOverride(db, key)`. Keys are in
  `OVERRIDE_KEYS` (such as `pro.monthlyCents`, `team.10.storageGb`). Unknown keys and bad values are refused,
  and `loadCatalogue` ignores them.
- Who is on a trial: `listTrials(db, { state: 'active' | 'ended' | 'all', now, limit, offset })`, joined to
  the `user` table for email and name. The admin guard is the caller's.
- Custom teams (more than 50 people): `customFromCents` gives the floor ($2.00 a person); the calculator sets the price.

## For the order form (D-190)

- The page's order buttons go to `/order?plan=pro|team&billing=monthly|yearly&currency=XXX[&seats=N][&custom=1]`,
  a placeholder (`src/landing/pricing/OrderPage.tsx`) that the form replaces.
- `POST /api/plans/quote` with `{ plan, seats?, billing, extraStorageBlocks?, currency }` returns
  `{ quote, priced, choice }`; `quote` is `{ usdCents, currency, amount, rate, fetchedAt, quotedAt, expiresAt }`,
  held for 24 hours (`quoteHolds`). `priceOf` and `snapshotQuote` are the same maths for the page.

## Exchange rates

From `https://open.er-api.com/v6/latest/USD` (ExchangeRate-API open access): free, no key, daily, and it includes
the naira. At most one fetch a day; a failed fetch serves the last good rates marked stale, and retries at most
hourly; with none, the page shows US dollars only. The page shows "Rates by ExchangeRate-API" with a link, as the
terms ask. Tests never reach the network: `tests/fixtures/open-er-api-usd.json` is a sample answer in the
provider's documented shape (the build machine cannot reach the host), with plausible, not real, rates.

## Open questions for the owner

- What happens to a lapsed trial's files after the 30-day read-only grace. `storageAccess` stops reading then.
- Whether to keep the hashed email key forever. It is what stops a second trial on the same address.
