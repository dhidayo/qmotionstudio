# Plans, prices and the Pro trial (D-188)

Framework-free TypeScript for the accounts Worker (D-187) to mount. Nothing here reads cookies, wrangler
settings or Better Auth: the Worker passes in its D1 binding, its `fetch`, the time and the signed-in account.

- `src/plans/catalogue.ts`: the default prices (US cents a month) and the price maths. Shared by page and server.
- `src/plans/limits.ts`: each plan's limits and storage, one source for the studio and the server.
- `src/plans/currency.ts`: currencies, conversion, rounding and the 24-hour quote.
- `src/plans/trial.ts`: the trial's rules (one per account and email, day-5 reminder, back to Free, 5 GB, 30-day grace).
- `server/plans/`: D1 storage for price overrides, exchange rates and trials; the API; the daily job.
- `server/migrations/0100_plans_and_trials.sql`: the tables `plan_price_override`, `exchange_rates`, `plan_trial`.

## In the Worker (D-189)

All joined:
- `handlePlansApi` is mounted in `server/app.ts` with the signed-in account. Routes: `GET /api/plans`,
  `GET` and `POST /api/plans/trial`, `POST /api/plans/quote` (paths in `src/plans/api.ts`).
- `runDailyPlanJobs` runs from `scheduled` in `server/index.ts`, on the cron in `wrangler.jsonc` (`17 6 * * *`).
  It fetches the rates, sends each trial's day-5 email once, records ended trials, and follows the lapsed-files
  rule: files above Free's 1 GB stay readable for 30 days, emails go 7 days and 1 day before the end, then the
  online copies above 1 GB are deleted (`lapsedSchedule` in `src/plans/trial.ts`). `server/plans/storage.ts`
  is where cloud storage plugs in; until then it counts and deletes nothing.
- Entitlements read `planWithTrial` and `limitsFor`; the studio's day-5 notice follows sign-in.
- The pricing page's trial button uses the account store and D-187's sign-in sheet.

## For the admin console (D-189, built)

The console's routes are in `server/adminApi.ts`. What they use from here:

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

- Whether to keep the hashed email key forever. It is what stops a second trial on the same address.
