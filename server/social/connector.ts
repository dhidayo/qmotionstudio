import { BRAND } from '../../src/brand';
import type { PlatformId, SocialMediaType } from '../../src/social/rules';
import type { Credentials } from './settings';

/**
 * What every platform's connector does (D-226). Each one is written against
 * the platform's official documentation and has NOT yet been tried against
 * the live API: that waits for the app's production address and each
 * platform's approval of the app (docs/social-posting.md).
 *
 * Connectors never log, and never put a token in an error: a failure is a
 * `SocialError` with a code and a plain sentence of our own, and the
 * platform's HTTP status at most.
 */

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** What a connector keeps, sealed as one value (server/social/crypto.ts). */
export type Tokens = {
  readonly accessToken: string;
  readonly refreshToken?: string;
  /** Milliseconds since 1970; absent when the platform did not say. */
  readonly expiresAt?: number;
  /** Facebook: the person's own token, kept only to withdraw the app's permission on disconnect. */
  readonly grantToken?: string;
};

/** One account the person connected: a Facebook Page, a channel, a profile. */
export type ConnectedIdentity = {
  /** The platform's own id for it. */
  readonly externalId: string;
  /** Its name, to show which one is connected. */
  readonly name: string;
  readonly tokens: Tokens;
};

export type MediaFile = {
  readonly type: SocialMediaType;
  readonly size: number;
  /** A time-limited address a platform can fetch the file from, for the platforms that need one. */
  readonly publicUrl: string;
  /** The file itself, read once, from the start. */
  readonly stream: () => Promise<ReadableStream<Uint8Array>>;
};

export type PostInput = {
  readonly caption: string;
  /** YouTube's title; others ignore it. */
  readonly title: string;
  /** The person's choice of who can see it, where the platform asks. */
  readonly privacy: 'public' | 'private';
};

export type PublishOutcome =
  | { readonly state: 'posted'; readonly postId: string; readonly url: string | null }
  /** Still being processed by the platform; `ref` is what to ask about next time. */
  | { readonly state: 'processing'; readonly ref: string };

export type AuthoriseInput = { readonly state: string; readonly redirectUri: string; readonly codeChallenge: string };

export interface Connector {
  readonly id: PlatformId;
  /** Whether this platform takes a PKCE challenge on its authorise address. */
  readonly pkce: boolean;
  authoriseUrl(input: AuthoriseInput): string;
  /** The code from the callback, for tokens. */
  exchangeCode(code: string, redirectUri: string, codeVerifier: string): Promise<Tokens>;
  /** New tokens before the old ones expire; null when the platform has no refresh. */
  refresh(tokens: Tokens): Promise<Tokens | null>;
  /** Who was connected: one account, or for Facebook each Page the person chose. */
  accounts(tokens: Tokens): Promise<ConnectedIdentity[]>;
  publishImage(account: ConnectedIdentity, media: MediaFile, input: PostInput): Promise<PublishOutcome>;
  publishVideo(account: ConnectedIdentity, media: MediaFile, input: PostInput): Promise<PublishOutcome>;
  /** Asks again about a post still processing. */
  checkPublish(account: ConnectedIdentity, ref: string, input: PostInput): Promise<PublishOutcome>;
  /** Withdraws the app's access at the platform where it allows it; false where it has no way. */
  revoke(tokens: Tokens): Promise<boolean>;
}

export type ConnectorFactory = (credentials: Credentials, fetcher: Fetch) => Connector;

export class SocialError extends Error {
  constructor(readonly code: string, message: string, readonly status = 0) {
    super(message);
  }
}

/** A platform refused: its status only, never its body (which can echo what was sent). */
export function refused(platform: string, response: Response): SocialError {
  if (response.status === 401) return new SocialError('RECONNECT', `${platform} asked for the account to be connected again.`, 401);
  if (response.status === 429) return new SocialError('PLATFORM_BUSY', `${platform} asked us to slow down. Try again later.`, 429);
  return new SocialError('PLATFORM_REFUSED', `${platform} did not accept the request.`, response.status);
}

export async function readJson<T>(platform: string, response: Response): Promise<T> {
  if (!response.ok) throw refused(platform, response);
  try {
    return await response.json() as T;
  } catch {
    throw new SocialError('PLATFORM_REFUSED', `${platform} sent an answer we could not read.`, response.status);
  }
}

export function form(values: Record<string, string>): URLSearchParams {
  return new URLSearchParams(values);
}

export function expiresAt(seconds: unknown, now = Date.now()): number | undefined {
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? now + seconds * 1000 : undefined;
}

export const unsupported = (platform: string, what: string): Promise<never> =>
  Promise.reject(new SocialError('UNSUPPORTED', `${platform} does not take ${what} from ${BRAND.name}.`));

/** A whole (small) file at once: pictures only, which are a few megabytes at most. */
export async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const part of chunks(stream, 1024 * 1024)) { parts.push(part); total += part.byteLength; }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.byteLength; }
  return out;
}

/** Reads a stream into pieces of exactly `size` bytes (the last may be shorter). */
export async function* chunks(stream: ReadableStream<Uint8Array>, size: number): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader();
  let buffer = new Uint8Array(new ArrayBuffer(size));
  let filled = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    let at = 0;
    while (at < value.byteLength) {
      const take = Math.min(size - filled, value.byteLength - at);
      buffer.set(value.subarray(at, at + take), filled);
      filled += take;
      at += take;
      if (filled === size) {
        yield buffer;
        buffer = new Uint8Array(new ArrayBuffer(size));
        filled = 0;
      }
    }
  }
  if (filled > 0) yield buffer.slice(0, filled);
}
