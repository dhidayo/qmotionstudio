-- The admin console (D-189), and the rest of the plans' wiring into the accounts Worker.
-- Numbered 0200 so it runs after the accounts service's (D-187) and the plans' (D-188).

-- A team plan's size, set by the admin console (and by orders, D-190). Better Auth reads it
-- as the user's `planSeats` (server/auth.ts); null for Free and Pro.
alter table "user" add column "planSeats" integer;

-- The audit log keeps what a change was before and after, as small JSON objects of plain
-- facts (never secrets, never copies of a person's details).
alter table "audit_log" add column "before" text;
alter table "audit_log" add column "after" text;
create index "audit_log_action_idx" on "audit_log" ("action", "at");

-- When each account last signed in, written by the session hook (server/auth.ts).
create table "user_activity" (
  "user_id" text not null primary key,
  "last_sign_in_at" integer not null
);

-- Requests per caller in a window, for the plans and admin routes (server/rateLimit.ts).
-- Keyed by the rule and a hash of the caller (an IP address or an admin's id).
create table "api_rate_limit" (
  "key" text not null primary key,
  "count" integer not null,
  "window_start" integer not null
);

-- The admin's settings that are not catalogue prices: the custom plan calculator's rates.
create table "admin_setting" (
  "key" text not null primary key,
  "value" text not null,          -- JSON
  "updated_at" integer not null,
  "updated_by" text
);

-- Quotes saved from the custom plan calculator, for D-190's orders to use.
create table "custom_quote" (
  "id" text not null primary key,
  "created_at" integer not null,
  "created_by" text,
  "label" text not null,
  "input" text not null,           -- JSON: the calculator's inputs
  "result" text not null,          -- JSON: the figures as quoted
  "currency" text not null,
  "total_usd_cents" integer not null
);
create index "custom_quote_created_idx" on "custom_quote" ("created_at");

-- Lapsed trials (the owner, D-189): files over Free's 1 GB stay readable for 30 days after a
-- trial ends, with an email 7 days and 1 day before those 30 days end; then the online copies
-- above 1 GB are deleted. Projects on a device are never touched.
alter table "plan_trial" add column "grace_warned_7_at" integer;
alter table "plan_trial" add column "grace_warned_1_at" integer;
-- When the copies above Free's allowance were deleted, or the grace was closed without
-- deleting (an upgrade, or the account was deleted); and which.
alter table "plan_trial" add column "grace_closed_at" integer;
alter table "plan_trial" add column "grace_outcome" text;
