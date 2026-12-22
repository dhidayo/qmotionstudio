/**
 * The secrets of posting to social media (D-226): other services' access
 * tokens encrypted at rest, the OAuth `state` and PKCE values, and the signed,
 * time-limited address a platform fetches an exported file from.
 *
 * One Worker secret, `SOCIAL_TOKEN_KEY` (32 random bytes, base64), is the root.
 * Two keys are derived from it with HKDF, one for AES-GCM and one for HMAC, so
 * no key does two jobs. Nothing here logs or returns a token or a key.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class SocialKeyError extends Error {}

function toBase64Url(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const plain = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = plain + '='.repeat((4 - (plain.length % 4)) % 4);
  const text = atob(padded);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i);
  return out;
}

export function randomToken(bytes = 32): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** A hex SHA-256, for keeping a lookup key (a state, a session id) without the value itself. */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** RFC 7636: a verifier of 43 to 128 characters, and its S256 challenge. */
export function pkceVerifier(): string {
  return randomToken(48);
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier));
  return toBase64Url(new Uint8Array(digest));
}

export type SocialKeys = { readonly seal: CryptoKey; readonly sign: CryptoKey };

/** Reads `SOCIAL_TOKEN_KEY`: exactly 32 bytes in base64 (`openssl rand -base64 32`). Throws otherwise. */
export async function socialKeys(secret: string | undefined): Promise<SocialKeys> {
  const text = (secret ?? '').trim();
  let raw: Uint8Array<ArrayBuffer>;
  try {
    raw = fromBase64Url(text);
  } catch {
    throw new SocialKeyError('SOCIAL_TOKEN_KEY is not base64.');
  }
  if (raw.byteLength !== 32) throw new SocialKeyError('SOCIAL_TOKEN_KEY must be 32 bytes, base64.');
  const root = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  const salt = encoder.encode('stovida-social-v1');
  const seal = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode('tokens') },
    root, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
  const sign = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode('media-url') },
    root, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify'],
  );
  return { seal, sign };
}

/**
 * AES-GCM with a fresh 12-byte IV each time; `context` (the owner and the
 * platform) is bound in as additional data, so a sealed value copied to
 * another row does not open. Written as `v1.<iv>.<ciphertext>`.
 */
export async function seal(keys: SocialKeys, plain: string, context: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(context) }, keys.seal, encoder.encode(plain));
  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(out))}`;
}

/** Opens a sealed value, or null when it was changed, sealed for another context or with another key. */
export async function unseal(keys: SocialKeys, sealed: string, context: string): Promise<string | null> {
  const [version, iv, body] = sealed.split('.');
  if (version !== 'v1' || iv === undefined || body === undefined) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(iv), additionalData: encoder.encode(context) }, keys.seal, fromBase64Url(body),
    );
    return decoder.decode(plain);
  } catch {
    return null;
  }
}

/** The signature on a media address: the media id and the time it stops working. */
export async function signMedia(keys: SocialKeys, mediaId: string, expires: number): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', keys.sign, encoder.encode(`media:${mediaId}:${String(expires)}`));
  return toBase64Url(new Uint8Array(mac));
}

export async function verifyMedia(keys: SocialKeys, mediaId: string, expires: number, signature: string, now: number): Promise<boolean> {
  if (!Number.isSafeInteger(expires) || expires < now) return false;
  let mac: Uint8Array<ArrayBuffer>;
  try {
    mac = fromBase64Url(signature);
  } catch {
    return false;
  }
  // crypto.subtle.verify compares in constant time.
  return crypto.subtle.verify('HMAC', keys.sign, mac, encoder.encode(`media:${mediaId}:${String(expires)}`));
}
