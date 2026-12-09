import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { PlansDb, PlansStatement } from '../db';

/**
 * D1's interface over Node's built-in SQLite, for the plans tests (D-188).
 * D1 is SQLite, so the migration and the queries run as they will there.
 */

function value(input: unknown): SQLInputValue {
  if (input === undefined) return null;
  if (typeof input === 'boolean') return input ? 1 : 0;
  return input as SQLInputValue;
}

class Statement implements PlansStatement {
  constructor(private readonly db: DatabaseSync, private readonly sql: string, private readonly params: unknown[] = []) {}

  bind(...values: unknown[]): PlansStatement {
    return new Statement(this.db, this.sql, values);
  }

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- D1's signature.
  first<T>(): Promise<T | null> {
    try {
      return Promise.resolve((this.db.prepare(this.sql).get(...this.params.map(value)) ?? null) as T | null);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- D1's signature.
  all<T>(): Promise<{ results: T[] }> {
    try {
      const statement = this.db.prepare(this.sql);
      if (/^\s*(select|with)\b/i.test(this.sql)) return Promise.resolve({ results: statement.all(...this.params.map(value)) as T[] });
      statement.run(...this.params.map(value));
      return Promise.resolve({ results: [] });
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  run(): Promise<unknown> {
    return this.all();
  }
}

export type MemoryDb = PlansDb & { readonly sqlite: DatabaseSync };

/**
 * A fresh database. `migrated` applies 0100_plans_and_trials.sql and 0200_admin.sql (D-189), over a `user`
 * and an `audit_log` table like the accounts service's (D-187).
 */
export function memoryDb(migrated = true): MemoryDb {
  const sqlite = new DatabaseSync(':memory:');
  if (migrated) {
    sqlite.exec('create table "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "plan" text, "planEndsAt" date)');
    sqlite.exec('create table "audit_log" ("id" text not null primary key, "at" integer not null, "action" text not null, "actor_id" text, '
      + '"target_type" text, "target_id" text, "detail" text, "ip" text)');
    sqlite.exec(readFileSync(new URL('../../migrations/0100_plans_and_trials.sql', import.meta.url), 'utf8'));
    sqlite.exec(readFileSync(new URL('../../migrations/0200_admin.sql', import.meta.url), 'utf8'));
  }
  return { sqlite, prepare: (sql) => new Statement(sqlite, sql) };
}
