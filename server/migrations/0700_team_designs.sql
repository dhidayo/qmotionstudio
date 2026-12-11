-- Team designs and comments (D-202). Numbered 0700 so it runs after D-201's.
-- Times are milliseconds since 1970, as the other tables.

-- Who saved each version: the project's owner, or a team member editing a shared design.
-- Null for versions saved before this migration.
alter table "cloud_version" add column "saved_by" text;

-- A cloud project shared with its owner's team. The project stays in the sharer's space
-- (their rows, their media in R2, their allowance); this row only says the team may open it.
-- One team a project: the team the sharer is on when they share it.
create table "team_design" (
  "team_owner_id" text not null,             -- the team, named by the account that pays for it
  "project_owner_id" text not null,          -- whose space the project is in (always the sharer)
  "project_id" text not null,
  "shared_by" text not null,
  "shared_at" integer not null,
  primary key ("project_owner_id", "project_id")
);
create index "team_design_team_idx" on "team_design" ("team_owner_id", "shared_at");

-- Comments on a team design, each pinned to a scene and a moment. A reply has a parent;
-- replies are one level deep. Deleted comments keep their row (without the words) so a
-- thread's replies still read in order.
create table "design_comment" (
  "id" text not null primary key,
  "project_owner_id" text not null,
  "project_id" text not null,
  "author_id" text not null,
  "parent_id" text,
  "body" text not null,                      -- plain text, at most 2,000 characters; mentions as <@user id>
  "scene_index" integer,
  "time_ms" integer,
  "created_at" integer not null,
  "edited_at" integer,
  "deleted_at" integer,
  "resolved_at" integer,
  "resolved_by" text
);
create index "design_comment_project_idx" on "design_comment" ("project_owner_id", "project_id", "created_at");

-- Who a comment mentions, whether they were emailed, and whether they have read it.
create table "design_comment_mention" (
  "comment_id" text not null,
  "user_id" text not null,
  "notified_at" integer,
  "read_at" integer,
  primary key ("comment_id", "user_id")
);
create index "design_comment_mention_user_idx" on "design_comment_mention" ("user_id", "read_at");
