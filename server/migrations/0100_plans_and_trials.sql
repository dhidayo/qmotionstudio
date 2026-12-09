-- Plans, prices, exchange rates and the 7-day Pro trial (D-188). See server/plans/README.md.
-- Numbered 0100 so it runs after the accounts service's own migrations (D-187).

-- Prices the admin console has changed (D-189), laid over src/plans/catalogue.ts's
-- defaults. One row a setting, such as 'pro.monthlyCents' or 'team.10.storageGb'.
create table "plan_price_override" (
  "key" text not null primary key,
  "value" integer not null,
  "updated_at" integer not null,
  "updated_by" text
);

-- Today's exchange rates from US dollars (open.er-api.com), at most one fetch a day.
-- One row a base currency; only 'USD' is used.
create table "exchange_rates" (
  "base" text not null primary key,
  "rates" text not null,          -- JSON: {"NGN": 1539.2, ...}
  "provider_updated_at" integer not null,
  "fetched_at" integer not null,  -- when the last good rates arrived
  "attempted_at" integer not null -- when a fetch was last tried, good or not
);

-- One trial an account, and one an email address: "email_key" is a SHA-256 of the
-- normalised address (src/plans/trial.ts), so the address itself is not kept here.
create table "plan_trial" (
  "user_id" text not null primary key,
  "email_key" text not null unique,
  "plan" text not null default 'pro',
  "started_at" integer not null,
  "ends_at" integer not null,
  "reminder_sent_at" integer,
  -- Filled once the end has been dealt with (server/plans/jobs.ts): bytes stored then,
  -- and until when they stay readable if that was over Free's allowance.
  "ended_at" integer,
  "stored_bytes_at_end" integer,
  "read_only_until" integer
);
create index "plan_trial_ends_idx" on "plan_trial" ("ends_at");
