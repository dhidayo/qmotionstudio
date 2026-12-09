/**
 * The part of Cloudflare D1 the plans code uses (D-188).
 *
 * Written out here so these files need nothing but the standard library: the
 * accounts service's own `D1Database` (D-187) and a real D1 binding both fit
 * it as they are.
 */

export interface PlansStatement {
  bind(...values: unknown[]): PlansStatement;
  // D1's own signatures: the caller names the row's shape.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  first<T = Record<string, unknown>>(): Promise<T | null>;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  all<T = Record<string, unknown>>(): Promise<{ readonly results: T[] }>;
  run(): Promise<unknown>;
}

export interface PlansDb {
  prepare(query: string): PlansStatement;
}

/** A JSON answer, as the rest of the API sends them. */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
