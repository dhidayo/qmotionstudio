-- The admin console needs a passkey (D-189, the owner's addition).

-- How each session was signed in: 'passkey', 'email-code', 'google', 'recovery' or 'other'.
-- Set by the session hook (server/auth.ts) from the endpoint that made the session; Better Auth
-- reads it as the session's `signInMethod`. Sessions from before this column have none, which
-- counts as not a passkey.
alter table "session" add column "signInMethod" text;

-- An admin's one-time recovery codes: ten at a time, each usable once instead of a passkey.
-- Only a keyed hash of each code is kept (server/adminSecurity.ts), never the code.
create table "admin_recovery_code" (
  "id" text not null primary key,
  "user_id" text not null references "user" ("id") on delete cascade,
  "code_hash" text not null,
  "created_at" integer not null,
  "used_at" integer
);
create index "admin_recovery_code_user_idx" on "admin_recovery_code" ("user_id");
