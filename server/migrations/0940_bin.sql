-- The Bin (D-220). Numbered 0940 so it runs after D-214's 0920 and cannot share a number
-- with another change made at the same time.
-- Only adds two columns, which are null on every row already there, and an index, so it is
-- safe on a database already in use: every design reads exactly as before until one is binned.
-- Times are milliseconds since 1970, as the other tables.

-- When the owner moved the design to the Bin, or null while it is not there. A binned design
-- keeps its versions and media (so it still counts towards storage), is left out of the
-- account's list, cannot be opened, saved or shared, and is deleted for good by the daily job
-- 30 days after this time.
alter table "cloud_project" add column "binned_at" integer;

-- The team the design was shared with when it was binned, or null if it was not shared.
-- Binning stops sharing it (the `team_design` row goes); this keeps enough to tell the owner
-- so in the Bin and when they restore it. Restoring does not share it again.
alter table "cloud_project" add column "bin_unshared_team" text;

-- The daily job finds binned designs across every account by this time.
create index if not exists "cloud_project_binned_idx" on "cloud_project" ("binned_at") where "binned_at" is not null;
