-- The service's own tables (D-187), beside Better Auth's.

-- What was done to accounts, by whom, when (server/audit.ts). Ids, not copies of people's details.
create table "audit_log" (
  "id" text not null primary key,
  "at" integer not null,
  "action" text not null,
  "actor_id" text,
  "target_type" text,
  "target_id" text,
  "detail" text,
  "ip" text
);
create index "audit_log_at_idx" on "audit_log" ("at");
create index "audit_log_actor_idx" on "audit_log" ("actor_id");
create index "audit_log_target_idx" on "audit_log" ("target_id");

-- Codes sent per email address, keyed by a hash of the address (server/limits.ts).
create table "code_send_limit" (
  "key" text not null primary key,
  "count" integer not null,
  "window_start" integer not null
);

-- The development mailbox (server/dev.ts). Only the development build writes it.
create table "dev_mailbox" (
  "id" text not null primary key,
  "at" integer not null,
  "recipient" text not null,
  "subject" text not null,
  "text" text not null,
  "html" text not null
);
create index "dev_mailbox_recipient_idx" on "dev_mailbox" ("recipient", "at");
