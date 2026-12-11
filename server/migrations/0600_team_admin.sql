-- Team administration (D-201): roles, a member's own plan kept while on a team, and the
-- company domain. Numbered 0600 so it runs after the cloud's 0500, on a database that
-- already has 0400's team tables: only columns and a table are added, nothing is dropped.

-- A member's role: admin, editor or viewer (the owner is the account whose own plan is
-- Team, and has no row here). Existing members become editors, the default.
alter table "team_member" add column "role" text not null default 'editor';

-- The joiner's own plan when they joined (paid Pro, say), given back on leaving or
-- removal if it has not ended by then; otherwise they go back to Free. Null for Free.
alter table "team_member" add column "own_plan" text;
alter table "team_member" add column "own_plan_seats" integer;
alter table "team_member" add column "own_plan_ends_at" integer;

-- The role an invitation gives, and who sent it (the owner, or an admin).
alter table "team_invite" add column "role" text not null default 'editor';
alter table "team_invite" add column "invited_by" text;

-- A team's company domain, one an owner: the domain of the owner's own sign-in address,
-- proved by a DNS TXT record holding the token, and whether its members are kept on.
create table "team_domain" (
  "owner_id" text not null primary key,
  "domain" text not null,
  "verify_token" text not null,              -- shown to the owner as the TXT record's value
  "verified_at" integer,
  "lock_members" integer not null default 0, -- 1: members on the domain cannot leave
  "created_at" integer not null,
  "checked_at" integer                       -- the last verification attempt
);
-- A domain is proved by one team at most.
create unique index "team_domain_verified_idx" on "team_domain" ("domain") where "verified_at" is not null;
