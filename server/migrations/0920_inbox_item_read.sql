-- One Inbox item marked read (D-214). Numbered 0920 so it runs after D-212's 0910
-- and cannot share a number with another change made at the same time.
-- Only adds a table and an index, so it is safe on a database already in use:
-- every comment reads exactly as before until someone marks one read.
-- Times are milliseconds since 1970, as the other tables.

-- A comment by someone else on a design the person shared, which they marked read on its
-- own (from Home or the Inbox). Until now such comments were read only all at once, by
-- `team_message_setting.feed_read_at`; a comment is unread when it is newer than that
-- and has no row here. One row a person and a comment; the row goes with the account.
create table if not exists "design_comment_read" (
  "user_id" text not null,
  "comment_id" text not null,
  "read_at" integer not null,
  primary key ("user_id", "comment_id")             -- also how every count looks a row up
);
