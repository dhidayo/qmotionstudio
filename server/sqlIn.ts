/**
 * Lists in SQL (`IN (?, ?, …)`), for queries that take many rows at once
 * instead of one query a row. D1 takes at most 100 bound values a
 * statement, so a long list is split into slices that leave room for the
 * statement's other values.
 */
export const IN_MAX = 90;

/** `?, ?, ?` for `count` values. */
export const marks = (count: number): string => Array.from({ length: count }, () => '?').join(', ');

/** `items` in slices of at most `size`. */
export function slices<T>(items: readonly T[], size = IN_MAX): T[][] {
  const out: T[][] = [];
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size));
  return out;
}
