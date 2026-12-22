-- Starred designs (D-219). Numbered 0930 so it runs after D-214's 0920 and cannot share
-- a number with another change made at the same time.
-- Only adds a column that starts empty, so it is safe on a database already in use:
-- every design reads as not starred until someone stars one.
-- Times are milliseconds since 1970, as the other tables.

-- When the owner starred the design, or null. On the design's own row, so it goes with the
-- design when it is deleted, and is read and changed only with the owner's id beside it.
alter table "cloud_project" add column "starred_at" integer;
