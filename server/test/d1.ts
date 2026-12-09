import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { D1Database, D1PreparedStatement, D1Result } from '../env';

/**
 * D1's interface over Node's built-in SQLite, for the server's tests and the
 * schema script (D-187). D1 is SQLite, so the same SQL runs the same; Better
 * Auth sees `prepare`, `batch` and `exec` and takes its D1 path, the one
 * production uses.
 */

function value(input: unknown): SQLInputValue {
  if (input === undefined) return null;
  if (typeof input === 'boolean') return input ? 1 : 0;
  if (input instanceof Date) return input.toISOString();
  return input as SQLInputValue;
}

class Statement implements D1PreparedStatement {
  constructor(private readonly db: DatabaseSync, private readonly sql: string, private readonly params: unknown[] = []) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new Statement(this.db, this.sql, values);
  }

  private returnsRows(): boolean {
    return /^\s*(select|pragma|with)\b/i.test(this.sql) || /\breturning\b/i.test(this.sql);
  }

  first<T = Record<string, unknown>>(): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params.map(value));
    return Promise.resolve((row ?? null) as T | null);
  }

  all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const statement = this.db.prepare(this.sql);
    if (this.returnsRows()) {
      const rows = statement.all(...this.params.map(value)) as T[];
      return Promise.resolve({ results: rows, success: true, meta: { changes: 0, last_row_id: 0 } });
    }
    const info = statement.run(...this.params.map(value));
    return Promise.resolve({ results: [], success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } });
  }

  run(): Promise<D1Result<unknown>> {
    return this.all();
  }
}

export function memoryD1(): D1Database & { readonly sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  return {
    sqlite,
    prepare: (sql) => new Statement(sqlite, sql),
    batch: async <T>(statements: D1PreparedStatement[]) => {
      const results: D1Result<T>[] = [];
      for (const statement of statements) results.push(await statement.all<T>());
      return results;
    },
    exec: (sql) => { sqlite.exec(sql); return Promise.resolve({ count: 1 }); },
  };
}

/** The repository's migrations, in order, as `wrangler d1 migrations apply` runs them. */
export function applyMigrations(db: { readonly sqlite: DatabaseSync }): void {
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    db.sqlite.exec(readFileSync(new URL(file, dir), 'utf8'));
  }
}
