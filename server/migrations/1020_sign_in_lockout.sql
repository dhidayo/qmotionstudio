-- Account lockout for emailed codes (security pass, 24 December 2026).
-- Wrong codes tried for one address, whoever tries them. Keyed by a hash of
-- the address, like code_send_limit, so the table never holds the address.
-- After too many in a day, signing in with a code to that address pauses
-- (server/lockout.ts); passkeys and Google still work.
create table if not exists "sign_in_failure" (
  "key" text not null primary key,
  "count" integer not null,
  "window_start" integer not null,
  "locked_until" integer
);
create index if not exists "sign_in_failure_window_idx" on "sign_in_failure" ("window_start");
