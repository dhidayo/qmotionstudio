-- Team messaging (D-206). Numbered 0800 so it runs after D-202's.
-- Times are milliseconds since 1970, as the other tables.

-- A conversation on a team: the team's own chat (one a team), or a direct conversation
-- between two people on it (one a pair). A kind of 'group' can come later without
-- changing these tables: its people go in `team_conversation_member` as a direct
-- conversation's do, and its name in `title`.
create table "team_conversation" (
  "id" text not null primary key,
  "team_owner_id" text not null,             -- the team, named by the account that pays for it
  "kind" text not null check ("kind" in ('team', 'direct', 'group')),
  "direct_key" text,                         -- a direct conversation's two account ids, sorted, joined by ':'
  "title" text,                              -- a group's name later; null for the others
  "created_by" text not null,
  "created_at" integer not null,
  "last_message_at" integer                  -- for ordering the list; null until the first message
);
create unique index "team_conversation_team_idx" on "team_conversation" ("team_owner_id") where "kind" = 'team';
create unique index "team_conversation_direct_idx" on "team_conversation" ("team_owner_id", "direct_key") where "kind" = 'direct';

-- Who is in a direct (later a group) conversation. The team chat has no rows here:
-- it is whoever is on the team now, asked afresh on every call.
create table "team_conversation_member" (
  "conversation_id" text not null,
  "user_id" text not null,
  "added_at" integer not null,
  primary key ("conversation_id", "user_id")
);
create index "team_conversation_member_user_idx" on "team_conversation_member" ("user_id");

-- A message. Plain text, 1 to 4,000 characters; mentions as <@user id>. A deleted
-- message keeps its row without its words, so the conversation still reads in order;
-- so does a message whose author deleted their account (`author_gone`).
create table "team_message" (
  "id" text not null primary key,
  "conversation_id" text not null,
  "author_id" text not null,
  "body" text not null,
  "created_at" integer not null,
  "edited_at" integer,
  "deleted_at" integer,
  "deleted_by" text,                         -- the author, or the owner or an admin moderating the team chat
  "author_gone" integer not null default 0   -- 1 once the author's account is deleted
);
-- Paging a conversation newest first, and counting what came after a read marker.
create index "team_message_conversation_idx" on "team_message" ("conversation_id", "created_at");

-- Who a message mentions, for the Inbox's mentions.
create table "team_message_mention" (
  "message_id" text not null,
  "user_id" text not null,
  primary key ("message_id", "user_id")
);
create index "team_message_mention_user_idx" on "team_message_mention" ("user_id");

-- Each person's place in each conversation: read up to `last_read_at` (a message's time),
-- when they last read it (`seen_at`, to tell who is reading it now), and the last email
-- about it (`notified_at`), for the quiet period.
create table "team_conversation_read" (
  "conversation_id" text not null,
  "user_id" text not null,
  "last_read_at" integer not null,
  "seen_at" integer,
  "notified_at" integer,
  primary key ("conversation_id", "user_id")
);
create index "team_conversation_read_user_idx" on "team_conversation_read" ("user_id");

-- A person's message settings: whether to email them about unread messages, and when
-- they last read the Inbox's comments on their shared designs.
create table "team_message_setting" (
  "user_id" text not null primary key,
  "emails" integer not null default 1,
  "feed_read_at" integer
);
