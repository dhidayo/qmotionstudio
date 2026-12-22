-- Each design's kind, shape and small picture in the account (D-221). Numbered 0960 so it
-- runs after D-214's 0920 and cannot share a number with another change made at the same time.
-- Only adds columns that may be empty, so it is safe on a database already in use: a design
-- saved before this reads as before until it is saved again.
-- Times are milliseconds since 1970, as the other tables.

-- The design's kind ('showcase' is Image, 'motionAd' is Video) and shape ('16:9', '4:3',
-- '1:1', '4:5', '9:16'), copied from its current version at every save that becomes current
-- (server/cloud/pictures.ts `recordLook`), so the list of designs can say them without
-- reading a document.
alter table "cloud_project" add column "mode" text;
alter table "cloud_project" add column "aspect" text;

-- The picture the studio drew, about 320 pixels wide, kept in R2 at `p/<owner>/<project>`:
-- its SHA-256 (also its ETag), its checked type (WebP, JPEG or PNG), its size, and when it
-- arrived. All empty until the first picture arrives. Deleted with the design.
alter table "cloud_project" add column "picture_hash" text;
alter table "cloud_project" add column "picture_type" text;
alter table "cloud_project" add column "picture_bytes" integer not null default 0;
alter table "cloud_project" add column "picture_at" integer;

-- Designs from before this change: kind and shape from the version that is current now.
update "cloud_project" set
  "mode" = (
    select case json_extract(v."document", '$.project.mode') when 'showcase' then 'showcase' when 'motionAd' then 'motionAd' end
      from "cloud_version" v
     where v."owner_id" = "cloud_project"."owner_id" and v."project_id" = "cloud_project"."id" and v."version" = "cloud_project"."current_version"
       and json_valid(v."document")
  ),
  "aspect" = (
    select case when json_extract(v."document", '$.project.aspect') in ('16:9', '4:3', '1:1', '4:5', '9:16') then json_extract(v."document", '$.project.aspect') end
      from "cloud_version" v
     where v."owner_id" = "cloud_project"."owner_id" and v."project_id" = "cloud_project"."id" and v."version" = "cloud_project"."current_version"
       and json_valid(v."document")
  )
where "mode" is null;
