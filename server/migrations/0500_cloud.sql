-- Cloud save (D-195): projects, their versions and their media, kept with the account.
-- Numbered 0500 so it runs after D-190's. Times are milliseconds since 1970, as the plans' tables.
-- Every table is keyed by the owner first: a row is only ever read or changed with the
-- signed-in account's id beside the id the browser sent.

-- One row a project. `id` is the studio's own project id, unique within its owner only.
create table "cloud_project" (
  "owner_id" text not null,
  "id" text not null,
  "name" text not null,
  "created_at" integer not null,
  "updated_at" integer not null,
  "size" integer not null,                   -- bytes of the current version's document
  "current_version" integer not null,        -- the version the project opens at
  "last_version" integer not null,           -- the highest version number given, so a number is never reused
  primary key ("owner_id", "id")
);
create index "cloud_project_updated_idx" on "cloud_project" ("owner_id", "updated_at");

-- The project's documents: the newest N per plan are kept (src/plans/limits.ts CLOUD_VERSIONS_KEPT).
create table "cloud_version" (
  "owner_id" text not null,
  "project_id" text not null,
  "version" integer not null,
  "created_at" integer not null,
  "kind" text not null,                      -- save, conflict (kept beside a newer one) or restore
  "name" text not null,
  "schema_version" integer not null,
  "size" integer not null,
  "document" text not null,                  -- JSON: the project and the media it refers to
  primary key ("owner_id", "project_id", "version")
);

-- Which media each version refers to, so media no version needs can be deleted.
create table "cloud_version_media" (
  "owner_id" text not null,
  "project_id" text not null,
  "version" integer not null,
  "hash" text not null,
  primary key ("owner_id", "project_id", "version", "hash")
);
create index "cloud_version_media_hash_idx" on "cloud_version_media" ("owner_id", "hash");

-- A photo, clip or track, stored once per account by its SHA-256 (R2 key: m/<owner>/<hash>).
create table "cloud_media" (
  "owner_id" text not null,
  "hash" text not null,
  "kind" text not null,                      -- image, video or audio
  "type" text not null,                      -- its MIME type
  "bytes" integer not null,
  "created_at" integer not null,
  primary key ("owner_id", "hash")
);

-- A large file arriving in parts (R2 multipart). Removed when completed or abandoned.
create table "cloud_upload" (
  "id" text not null primary key,
  "owner_id" text not null,
  "hash" text not null,
  "kind" text not null,
  "type" text not null,
  "declared_bytes" integer not null,
  "r2_upload_id" text not null,
  "created_at" integer not null
);
create index "cloud_upload_owner_idx" on "cloud_upload" ("owner_id", "created_at");
