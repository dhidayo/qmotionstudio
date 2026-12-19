-- Team groups (D-211). Numbered 0900 so it runs after D-206's 0800.
-- Only adds nullable columns and an index, so it is safe on a database that
-- already holds conversations and messages: every existing row reads as before
-- (not archived, an ordinary message).

-- A group the owner or an admin archived (deleted): nobody can reach it any more.
-- Null for every conversation still in use, and always for the team chat and direct ones.
alter table "team_conversation" add column "archived_at" integer;

-- A line the app writes in a group, not a person: "Ada created the group",
-- "Ada added Grace", "Ada added themselves to the group", and so on.
-- One of 'created', 'renamed', 'added', 'removed', 'self-added', 'left';
-- null for an ordinary message. For 'added' and 'removed' the body holds the
-- people as <@user id>; for 'renamed' it holds the new name.
alter table "team_message" add column "event" text;

-- Finding a team's groups for the owner's and admins' Groups view.
create index if not exists "team_conversation_kind_idx" on "team_conversation" ("team_owner_id", "kind");
