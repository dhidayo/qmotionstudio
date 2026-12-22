-- Folders (D-224): "My folders" for a person's own designs, "Team folders" for the designs
-- shared with their team. One level deep: a folder holds designs, never other folders.
-- Times are milliseconds since 1970, as the other tables.
--
-- A folder only says where a design is filed. The design stays where it is (its owner's
-- space, D-195), and it still appears in Recent and All designs whatever its folder.

-- A folder. `space` is 'personal' (keyed by the account that owns it) or 'team' (keyed by
-- the team, named by the account that pays for it, as team_design is).
create table "design_folder" (
  "id" text not null primary key,
  "space" text not null,                     -- personal or team
  "owner_id" text not null,                  -- personal: the account; team: the team's owner
  "name" text not null,                      -- at most 60 characters, cleaned (src/library/folderRules.ts)
  "created_by" text not null,
  "created_at" integer not null,
  "updated_at" integer not null
);
create index "design_folder_owner_idx" on "design_folder" ("space", "owner_id", "created_at");

-- A design filed in a folder. The key holds the rule: a design is in at most one personal
-- folder (its owner's) and, while shared, at most one team folder (its team's), since a
-- design is shared with one team at a time. Removed with the folder (designs go back to
-- No folder), with the design, and from a team folder when the design stops being shared.
create table "design_folder_item" (
  "space" text not null,                     -- personal or team, as its folder's
  "project_owner_id" text not null,          -- whose space the design is in
  "project_id" text not null,
  "folder_id" text not null,
  "filed_by" text not null,
  "filed_at" integer not null,
  primary key ("space", "project_owner_id", "project_id")
);
create index "design_folder_item_folder_idx" on "design_folder_item" ("folder_id");
