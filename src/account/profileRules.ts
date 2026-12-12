/**
 * The profile's rules (D-204), shared by the browser and the Worker so the
 * two cannot disagree: the display name, the picture's types and size, and
 * the addresses a picture may be shown from. No imports: the server reads it.
 */

export const ACCOUNT_API = '/api/account';
export const PROFILE_PATH = `${ACCOUNT_API}/profile`;
export const AVATAR_PATH = `${ACCOUNT_API}/avatar`;

/** A display name's length, in characters, once trimmed. */
export const NAME_MAX = 80;

/** The picture's upload limit. The browser sends 256 by 256 WebP, far under it. */
export const AVATAR_MAX_BYTES = 512 * 1024;
/** The side the browser scales a picture to before sending it. */
export const AVATAR_SIDE = 256;

export type AvatarType = 'image/webp' | 'image/png' | 'image/jpeg';
export const AVATAR_TYPES: readonly AvatarType[] = ['image/webp', 'image/png', 'image/jpeg'];
export const AVATAR_EXTENSIONS: Readonly<Record<AvatarType, string>> = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' };

/** The stored picture's address: `/api/account/avatar/<user id>/<32 hex>.<webp|png|jpg>`. */
export const AVATAR_URL_PATTERN = /^\/api\/account\/avatar\/([A-Za-z0-9_-]{1,64})\/([0-9a-f]{32}\.(?:webp|png|jpg))$/;

/** A Google account's picture (D-187's Google sign-in), shown as Google gives it. */
const GOOGLE_PICTURE = /^https:\/\/lh3\.googleusercontent\.com\/[^\s"'<>]+$/;

/** Control characters (C0, DEL and C1): never part of a name. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * A display name as typed, made ready to store, or the reason it cannot be.
 * Trimmed; 1 to 80 characters; no control characters such as a new line.
 */
export function checkName(input: unknown): { readonly ok: true; readonly name: string } | { readonly ok: false; readonly message: string } {
  if (typeof input !== 'string') return { ok: false, message: 'Type your name.' };
  const name = input.trim();
  if (name === '') return { ok: false, message: 'Type your name.' };
  if (CONTROL.test(name)) return { ok: false, message: 'Your name can only have letters, spaces and punctuation in it.' };
  if ([...name].length > NAME_MAX) return { ok: false, message: `Your name can be at most ${String(NAME_MAX)} characters.` };
  return { ok: true, name };
}

export function isAvatarType(type: string): type is AvatarType {
  return (AVATAR_TYPES as readonly string[]).includes(type);
}

/**
 * What the bytes are, by their first bytes rather than by what the request
 * says: PNG's signature, JPEG's start of image, or a RIFF file of type WEBP.
 * Null for anything else.
 */
export function sniffImage(bytes: Uint8Array): AvatarType | null {
  const at = (i: number): number => bytes[i] ?? -1;
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => at(i) === b)) return 'image/png';
  if (bytes.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46
    && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'image/webp';
  return null;
}

/** The picture an account's `image` field may be shown from, or null for the default (initials) avatar. */
export function avatarSource(image: unknown): string | null {
  if (typeof image !== 'string' || image.length > 2048) return null;
  if (AVATAR_URL_PATTERN.test(image)) return image;
  if (GOOGLE_PICTURE.test(image)) return image;
  return null;
}

/** The R2 key of a stored picture, from its address; null for anything that is not ours. */
export function avatarKey(image: unknown): string | null {
  if (typeof image !== 'string') return null;
  const match = AVATAR_URL_PATTERN.exec(image);
  return match === null ? null : `avatars/${match[1] ?? ''}/${match[2] ?? ''}`;
}
