/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/**
 * Ambient declarations for platform APIs that lib.dom does not yet describe.
 *
 * §17 forbids `any` and `@ts-ignore`, so anything the standard libs are missing
 * gets declared properly here instead of being cast away at the call site.
 *
 * WorkerGlobalScope.fonts is implemented in all three engines — Firefox since
 * 105, WebKit via bug 224178 — but TypeScript's WebWorker lib does not declare
 * it. The export worker needs it for §3E: faces added to the *document's*
 * FontFaceSet are invisible inside a worker, so it loads its own copies.
 */
interface WorkerGlobalScope {
  readonly fonts: FontFaceSet;
}

/** Build-time switches. */
interface ImportMetaEnv {
  /** "1" to allow switching tier inside a production build (D-093). Read through `src/entitlements` only. */
  readonly VITE_TIER_TOGGLE?: string;
  /**
   * The Turnstile site key for "Email me a code" (D-187). Cloudflare's test
   * key, 1x00000000000000000000AA, when unset: the owner's real key is set
   * for the production build.
   */
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}

/**
 * `inert` (D-203). React 18 does not know the attribute yet, so it passes it
 * through as written: an empty string turns it on, leaving it out turns it
 * off. Set it through `inertWhen` in src/ui/team/viewOnly.ts.
 */
declare module 'react' {
  interface HTMLAttributes<T> {
    inert?: '' | undefined;
  }
}

export {};
