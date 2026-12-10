-- Orders by hand, and team seats (D-190). Numbered 0400 so it runs after D-189's.

-- One row an order. Prices are US cents; the buyer's currency and the rate are kept as they
-- were when the order was placed. Times are milliseconds since 1970, as the plans' tables.
create table "plan_order" (
  "id" text not null primary key,
  "reference" text not null unique,          -- QMS-7K4P2: what the buyer writes on the transfer
  "user_id" text not null,
  "status" text not null,                    -- awaiting-payment, paid, expired, cancelled, refunded
  "created_at" integer not null,
  "updated_at" integer not null,

  -- What was ordered, priced again by the server (never the browser's figure).
  "plan" text not null,                      -- pro or team
  "seats" integer,                           -- a team's size; null for Pro
  "billing" text not null,                   -- monthly or yearly
  "extra_storage_blocks" integer not null default 0,
  "storage_gb" integer not null,
  "quote_id" text,                           -- a custom team's saved quote (D-189), or null
  "usd_cents" integer not null,              -- the binding price, for one billing period
  "currency" text not null,
  "currency_amount" real not null,           -- in the currency's own units, as shown
  "rate" real not null,
  "rate_fetched_at" integer not null,

  -- Who is buying.
  "buyer_name" text not null,
  "buyer_email" text not null,
  "organisation" text,
  "country" text not null,
  "note" text,

  -- Consent: the wording's version and when each box was ticked (none is ticked in advance).
  "consent_version" text not null,
  "consent_terms_at" integer not null,
  "consent_start_now_at" integer not null,
  "consent_news" integer not null default 0,
  "consent_news_at" integer,

  -- Awaiting payment: the day-5 reminder, and expiry on day 8.
  "reminder_sent_at" integer,
  "expired_at" integer,

  -- Paid.
  "paid_at" integer,                         -- the date of payment the admin entered
  "payment_reference" text,
  "marked_paid_at" integer,
  "marked_paid_by" text,
  "period_starts_at" integer,
  "period_ends_at" integer,
  "renewal_7_sent_at" integer,
  "renewal_1_sent_at" integer,

  -- Cancelled or refunded.
  "cancelled_at" integer,
  "cancelled_by" text,
  "cancel_reason" text,
  "refunded_at" integer,
  "refunded_by" text,
  "refund_usd_cents" integer,
  "refund_reason" text,

  -- A paid plan that ended unpaid: the trial's rules for files over Free's allowance (D-189).
  "lapse_settled_at" integer,
  "lapse_read_only_until" integer,
  "lapse_warned_7_at" integer,
  "lapse_warned_1_at" integer,
  "lapse_closed_at" integer,
  "lapse_outcome" text
);
create index "plan_order_user_idx" on "plan_order" ("user_id", "created_at");
create index "plan_order_status_idx" on "plan_order" ("status", "created_at");
create index "plan_order_ends_idx" on "plan_order" ("period_ends_at");

-- Product news (D-190): the latest choice an account made, when, and the wording it saw.
create table "marketing_consent" (
  "user_id" text not null primary key,
  "opted_in" integer not null,
  "at" integer not null,
  "consent_version" text not null,
  "source" text not null                     -- where it was given: 'order'
);

-- Team seats (D-190): one team an account, named by its owner's id; the owner pays.
create table "team_member" (
  "user_id" text not null primary key,       -- a person is in one team at most
  "owner_id" text not null,
  "joined_at" integer not null,
  "invite_id" text
);
create index "team_member_owner_idx" on "team_member" ("owner_id");

-- Invitations, by email, for 7 days. Only a SHA-256 of the link's token is kept.
create table "team_invite" (
  "id" text not null primary key,
  "owner_id" text not null,
  "email" text not null,
  "token_hash" text not null unique,
  "created_at" integer not null,
  "expires_at" integer not null,
  "accepted_at" integer,
  "accepted_by" text,
  "revoked_at" integer
);
create index "team_invite_owner_idx" on "team_invite" ("owner_id", "created_at");
