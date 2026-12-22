-- Posting to connected social media accounts (D-226). Built and switched off:
-- until SOCIAL_POSTING is "on", nothing writes to these tables.
-- Only adds tables and indexes, so it is safe on a database already in use.
-- Times are milliseconds since 1970, as the other tables. Every row belongs to
-- one Stovida account (owner_id) and goes with it when the account is deleted.

-- One connected account at a platform: a Facebook Page, an Instagram account,
-- a LinkedIn profile, a YouTube channel, a TikTok or X account. `tokens` is the
-- platform's access and refresh tokens, encrypted with AES-GCM under the Worker
-- secret SOCIAL_TOKEN_KEY (server/social/crypto.ts): never stored or sent in
-- the clear. `name` is only to show which account is connected.
create table if not exists "social_account" (
  "id" text primary key not null,
  "owner_id" text not null,
  "platform" text not null,
  "external_id" text not null,
  "name" text not null,
  "tokens" text not null,
  "token_expires_at" integer,
  "created_at" integer not null,
  "updated_at" integer not null,
  unique ("owner_id", "platform", "external_id")
);
create index if not exists "social_account_owner" on "social_account" ("owner_id");

-- A connection in progress: the OAuth `state`, kept as a hash, bound to the
-- account and to the session that started it, used once, and good for ten
-- minutes. `verifier` is the PKCE code verifier, encrypted as the tokens are.
create table if not exists "social_oauth_state" (
  "state_hash" text primary key not null,
  "owner_id" text not null,
  "session_hash" text not null,
  "platform" text not null,
  "verifier" text not null,
  "expires_at" integer not null
);
create index if not exists "social_oauth_state_expires" on "social_oauth_state" ("expires_at");

-- An exported file sent up to be posted, kept in R2 at social/<owner>/<id>.
-- Deleted once its post is done, and by the daily job (server/social/jobs.ts)
-- otherwise.
create table if not exists "social_media" (
  "id" text primary key not null,
  "owner_id" text not null,
  "r2_key" text not null,
  "type" text not null,
  "declared_bytes" integer not null,
  "r2_upload_id" text,
  "status" text not null,                          -- 'uploading' | 'ready'
  "created_at" integer not null
);
create index if not exists "social_media_owner" on "social_media" ("owner_id");
create index if not exists "social_media_created" on "social_media" ("created_at");

-- One post to one connected account, and how it went. The words are kept only
-- while the post is processing, and cleared once it is posted or has failed.
create table if not exists "social_post" (
  "id" text primary key not null,
  "owner_id" text not null,
  "account_id" text not null,
  "media_id" text,
  "platform" text not null,
  "status" text not null,                          -- 'processing' | 'posted' | 'failed'
  "caption" text,
  "title" text,
  "privacy" text not null,
  "external_ref" text,
  "external_post_id" text,
  "post_url" text,
  "error_code" text,
  "message" text,
  "created_at" integer not null,
  "updated_at" integer not null
);
create index if not exists "social_post_owner" on "social_post" ("owner_id");
