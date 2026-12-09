/**
 * The one module the Workers runtime provides that this code imports. Declared
 * here rather than through `@cloudflare/workers-types` (see server/env.ts).
 */
declare module 'cloudflare:workers' {
  export function waitUntil(promise: Promise<unknown>): void;
}
