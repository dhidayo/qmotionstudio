/**
 * Posting to connected social media accounts (D-226): what the page and the
 * Worker (server/social/) agree on. Built and switched off: the server answers
 * every route with 404 until the owner turns it on, and the page then shows
 * nothing.
 */

export const SOCIAL_API = '/api/social';

export const PLATFORM_IDS = ['facebook', 'instagram', 'linkedin', 'youtube', 'tiktok', 'x'] as const;
export type PlatformId = (typeof PLATFORM_IDS)[number];

export function isPlatformId(value: unknown): value is PlatformId {
  return typeof value === 'string' && (PLATFORM_IDS as readonly string[]).includes(value);
}

export type PlatformFacts = {
  readonly id: PlatformId;
  /** The name people know it by. */
  readonly name: string;
  /** What kind of thing is connected: "Page", "channel", "account". */
  readonly accountWord: string;
  readonly image: boolean;
  readonly video: boolean;
};

/** What each platform takes from the app. YouTube takes videos only. */
export const PLATFORMS: Readonly<Record<PlatformId, PlatformFacts>> = {
  facebook: { id: 'facebook', name: 'Facebook', accountWord: 'Page', image: true, video: true },
  instagram: { id: 'instagram', name: 'Instagram', accountWord: 'account', image: true, video: true },
  linkedin: { id: 'linkedin', name: 'LinkedIn', accountWord: 'profile', image: true, video: true },
  youtube: { id: 'youtube', name: 'YouTube', accountWord: 'channel', image: false, video: true },
  tiktok: { id: 'tiktok', name: 'TikTok', accountWord: 'account', image: true, video: true },
  x: { id: 'x', name: 'X', accountWord: 'account', image: true, video: true },
};

/** Exported files come up in parts of this size, as cloud save's do (D-195). */
export const SOCIAL_PART_BYTES = 8 * 1024 * 1024;
/** The largest file that can be posted: a long video at a high quality. */
export const SOCIAL_MAX_BYTES = 512 * 1024 * 1024;
/** The file types the app exports and the platforms accept. */
export const SOCIAL_MEDIA_TYPES = ['image/jpeg', 'image/png', 'video/mp4'] as const;

/**
 * The largest picture that can be sent (D-232): some platforms are sent a
 * picture whole, read into the Worker's memory, so pictures are held to 8 MB.
 */
export const SOCIAL_PICTURE_MAX_BYTES = 8 * 1024 * 1024;

/** Whether a file's first bytes are what its type says: a JPEG, a PNG, or an MP4 (an ISO media file with an `ftyp` box first). */
export function matchesSocialType(type: SocialMediaType, head: Uint8Array): boolean {
  const at = (offset: number, bytes: readonly number[]): boolean => bytes.every((byte, index) => head[offset + index] === byte);
  if (type === 'image/jpeg') return at(0, [0xff, 0xd8, 0xff]);
  if (type === 'image/png') return at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return at(4, [0x66, 0x74, 0x79, 0x70]);
}
export type SocialMediaType = (typeof SOCIAL_MEDIA_TYPES)[number];

export function isSocialMediaType(value: unknown): value is SocialMediaType {
  return typeof value === 'string' && (SOCIAL_MEDIA_TYPES as readonly string[]).includes(value);
}

/** Words that go with a post. X allows the fewest (280), and is checked on its own. */
export const CAPTION_MAX = 2200;
export const TITLE_MAX = 100;

export type SocialAccount = {
  readonly id: string;
  readonly platform: PlatformId;
  readonly name: string;
  readonly connectedAt: number;
};

export type PostStatus = 'processing' | 'posted' | 'failed';

export type SocialPost = {
  readonly id: string;
  readonly platform: PlatformId;
  readonly status: PostStatus;
  /** Where the post can be seen, once it is up and the platform says. */
  readonly url: string | null;
  /** A plain sentence when it failed. */
  readonly message: string | null;
};

export type SocialStatus = { readonly on: true; readonly platforms: readonly PlatformId[] };
