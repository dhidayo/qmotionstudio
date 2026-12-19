-- Where the profile picture came from (D-212). Numbered 0910 so it runs after D-206's
-- and cannot share a number with another change made at the same time.
-- Times are milliseconds since 1970, as the other tables.

-- One row an account once its picture is decided: 'upload' (the person chose one),
-- 'removed' (the person took theirs away) or 'google' (copied once from their Google
-- account at a Google sign-in, server/account/googlePicture.ts). No row: nothing has
-- been decided yet, so a Google sign-in may copy the Google picture. A row is never
-- turned back into no row while the account lasts, so a picture the person uploaded
-- or removed is never replaced by the Google one.
create table if not exists "avatar_source" (
  "user_id" text not null primary key,
  "source" text not null check ("source" in ('upload', 'removed', 'google')),
  "updated_at" integer not null
);

-- Accounts from before this table. A picture already uploaded is the person's own.
insert or ignore into "avatar_source" ("user_id", "source", "updated_at")
  select "id", 'upload', cast(strftime('%s', 'now') as integer) * 1000
  from "user" where "image" like '/api/account/avatar/%';

-- Someone who removed a picture: never filled in again. So is a Google account with no
-- picture at all, since its Google picture was there at sign-up and has been taken away.
insert or ignore into "avatar_source" ("user_id", "source", "updated_at")
  select "id", 'removed', cast(strftime('%s', 'now') as integer) * 1000
  from "user" where ("image" is null or "image" not like '/api/account/avatar/%') and (
    exists (select 1 from "audit_log" where "audit_log"."target_id" = "user"."id" and "audit_log"."action" = 'account.avatar.removed')
    or ("image" is null and exists (select 1 from "account" where "account"."userId" = "user"."id" and "account"."providerId" = 'google'))
  );
