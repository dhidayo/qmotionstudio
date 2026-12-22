import { PLATFORM_IDS, type PlatformId } from '../../src/social/rules';
import type { Env } from '../env';

/**
 * The switch for posting to social media (D-226). Everything is off unless
 * all of these hold:
 *
 * - the Worker var `SOCIAL_POSTING` is exactly "on" (left unset in
 *   wrangler.jsonc for staging and production until the owner is ready);
 * - `SOCIAL_TOKEN_KEY` is set (checked when it is first used);
 * - for each platform, both its client id and its secret are set;
 * - `SOCIAL_TESTERS` (a secret) names who may use it: comma-separated email
 *   addresses while the platforms review the app, or exactly `*` to open it
 *   to everyone signed in.
 *
 * Everyone not on the list gets the same 404 as when it is off. An unset,
 * empty or comma-only list means posting is off (D-232): it fails closed, so
 * a mistyped or deleted secret never opens it to everyone.
 */

export type Credentials = { readonly clientId: string; readonly clientSecret: string };

export type SocialSettings = {
  readonly tokenKey: string;
  /** Lower-cased; null only when `SOCIAL_TESTERS` is exactly `*` and everyone signed in may use it. */
  readonly testers: ReadonlySet<string> | null;
  readonly platforms: Readonly<Partial<Record<PlatformId, Credentials>>>;
};

/** The secret and var names for each platform's client, in the order of PLATFORM_IDS. */
export const CREDENTIAL_NAMES: Readonly<Record<PlatformId, readonly [keyof Env, keyof Env]>> = {
  facebook: ['FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET'],
  instagram: ['INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET'],
  linkedin: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
  youtube: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
  tiktok: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
  x: ['X_CLIENT_ID', 'X_CLIENT_SECRET'],
};

function text(env: Env, name: keyof Env): string {
  const value = env[name];
  return typeof value === 'string' ? value.trim() : '';
}

/** The settings, or null when posting to social media is off. */
export function socialSettings(env: Env): SocialSettings | null {
  if (text(env, 'SOCIAL_POSTING') !== 'on') return null;
  const tokenKey = text(env, 'SOCIAL_TOKEN_KEY');
  if (tokenKey === '') return null;
  const platforms: Partial<Record<PlatformId, Credentials>> = {};
  for (const id of PLATFORM_IDS) {
    const [idName, secretName] = CREDENTIAL_NAMES[id];
    const clientId = text(env, idName);
    const clientSecret = text(env, secretName);
    if (clientId !== '' && clientSecret !== '') platforms[id] = { clientId, clientSecret };
  }
  if (Object.keys(platforms).length === 0) return null;
  const testers = text(env, 'SOCIAL_TESTERS');
  // Everyone, only when asked for in so many words (D-232).
  if (testers === '*') return { tokenKey, testers: null, platforms };
  const list = testers.split(',').map((value) => value.trim().toLowerCase()).filter((value) => value !== '' && value !== '*');
  // No one named: off, never open to all.
  if (list.length === 0) return null;
  return { tokenKey, testers: new Set(list), platforms };
}

/** Whether this signed-in person may use it at all. */
export function mayUse(settings: SocialSettings, email: string): boolean {
  return settings.testers === null || settings.testers.has(email.trim().toLowerCase());
}

export function enabledPlatforms(settings: SocialSettings): PlatformId[] {
  return PLATFORM_IDS.filter((id) => settings.platforms[id] !== undefined);
}
