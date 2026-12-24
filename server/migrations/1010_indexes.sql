-- Indexes for the columns the server searches and sorts by (performance
-- pass, 24 December 2026). Found by running every server query through
-- SQLite's query planner against the full schema: each of these queries read
-- a whole table. Only adds indexes, so it is safe on a database in use.

-- Deleting a design, or emptying the Bin, takes it out of every folder.
create index if not exists "design_folder_item_project_idx" on "design_folder_item" ("project_owner_id", "project_id");
-- An account's folders, when the account is deleted (the existing index leads with "space").
create index if not exists "design_folder_owner_only_idx" on "design_folder" ("owner_id");

-- A deleted account's messages are blanked and their mentions removed.
create index if not exists "team_message_author_idx" on "team_message" ("author_id");

-- The admin's lists, newest first.
create index if not exists "user_created_idx" on "user" ("createdAt");
create index if not exists "plan_order_created_idx" on "plan_order" ("created_at");
create index if not exists "plan_trial_started_idx" on "plan_trial" ("started_at");

-- Clearing old rate-limit windows.
create index if not exists "code_send_limit_window_idx" on "code_send_limit" ("window_start");
create index if not exists "api_rate_limit_window_idx" on "api_rate_limit" ("window_start");

-- Sharing to social media: an account's sign-ins on deletion, and the daily job's timed-out and old posts.
create index if not exists "social_oauth_state_owner" on "social_oauth_state" ("owner_id");
create index if not exists "social_post_status_created" on "social_post" ("status", "created_at");
create index if not exists "social_post_updated" on "social_post" ("updated_at");

-- Files on messages and comments (D-234): the daily job's deleted and never-sent files.
create index if not exists "attachment_deleted_idx" on "attachment" ("deleted_at") where "deleted_at" is not null;
create index if not exists "attachment_pending_idx" on "attachment" ("created_at") where "parent_id" is null;
