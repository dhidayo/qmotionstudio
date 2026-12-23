-- Files attached to team messages and design comments (D-234). Numbered 1000 so
-- it runs after every change before it. Only adds a table and an index, so it
-- is safe on a database already in use.
--
-- The file itself is in R2 under `key`; this row says whose it is, what it is
-- and what it belongs to. `parent_kind` is 'message' or 'comment' and
-- `parent_id` that message's or comment's id; both are null from upload until
-- the message or comment is sent, and an upload never sent is removed by the
-- daily job after a day. `team_owner_id` is the uploader's team when they
-- uploaded it: a file is only ever attached within that team. `deleted_at` is
-- set when its message or comment is deleted, and the daily job then removes
-- the file from R2 and this row. `type` is what the file's own bytes say it is,
-- never what the browser claimed. Times are milliseconds since 1970.
create table if not exists "attachment" (
  "id" text not null primary key,
  "uploader_id" text not null,
  "team_owner_id" text not null,
  "parent_kind" text,
  "parent_id" text,
  "key" text not null,
  "name" text not null,
  "type" text not null,
  "bytes" integer not null,
  "created_at" integer not null,
  "deleted_at" integer
);
create index if not exists "attachment_parent" on "attachment" ("parent_kind", "parent_id");
create index if not exists "attachment_uploader" on "attachment" ("uploader_id");
