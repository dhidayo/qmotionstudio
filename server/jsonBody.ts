import { readCapped } from './cloud/routes';

/**
 * A JSON object from a request's body, read only up to `max` bytes
 * (security pass, 24 December 2026), so nobody can make the Worker read and
 * parse a huge body. Every route that takes JSON reads it this way or with
 * readCapped directly.
 */
export const JSON_BODY_MAX = 16 * 1024;

export type JsonBody =
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly reason: 'too-large' | 'not-json' };

export async function readJsonObject(request: Pick<Request, 'headers' | 'body'>, max = JSON_BODY_MAX): Promise<JsonBody> {
  const bytes = await readCapped(request, max);
  if (bytes === null) return { ok: false, reason: 'too-large' };
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? { ok: true, value: parsed as Record<string, unknown> }
      : { ok: false, reason: 'not-json' };
  } catch {
    return { ok: false, reason: 'not-json' };
  }
}
