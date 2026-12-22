-- AI credits used each month (D-230). Numbered 0990 so it runs after every change
-- before it and cannot share a number with another made at the same time.
-- Only adds a table, so it is safe on a database already in use.
--
-- Counts only: no prompt, no answer and nothing the person typed is stored.
-- `pool` is the account's id, or for a Team the team owner's id, whose people
-- share one allowance. `month` is "YYYY-MM" in UTC; a new month is a new row,
-- so nothing has to be reset. Times are milliseconds since 1970, as elsewhere.
create table if not exists "ai_usage" (
  "pool" text not null,
  "month" text not null,
  "credits" integer not null default 0,
  "updated_at" integer not null,
  primary key ("pool", "month")
);
