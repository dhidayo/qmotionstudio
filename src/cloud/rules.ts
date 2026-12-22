import type { MediaKind } from '../media/store';
import type { DesignLook } from './pictures';

/**
 * Cloud save's rules (D-195), in one place for the studio and the Worker.
 *
 * Pure and free of the DOM, so the server imports exactly what the app
 * checks against and the two can never disagree about what may be stored.
 * The video and audio lists repeat the decoders' own (the video and audio decode.ts files)
 * rather than importing them, which would carry the decoders into the
 * Worker; `rules.test.ts` holds them equal.
 */

/** The API's root. */
export const CLOUD_API = '/api/cloud';

/** The photo types the studio decodes (src/media/image/decode.ts), with HEIC, which it converts. */
export const CLOUD_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/heic', 'image/heif'] as const;

/** What each kind of media may be: the types and sizes the studio already accepts. */
export const CLOUD_MEDIA_RULES: Readonly<Record<MediaKind, { readonly types: readonly string[]; readonly maxBytes: number }>> = {
  // Photos have no cap of their own in the studio; 40 MB is well above any camera's.
  image: { types: CLOUD_IMAGE_TYPES, maxBytes: 40 * 1024 * 1024 },
  video: { types: ['video/mp4', 'video/webm', 'video/quicktime'], maxBytes: 80 * 1024 * 1024 },
  audio: { types: ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/webm'], maxBytes: 40 * 1024 * 1024 },
};

/**
 * Files up to this size go up in one request; larger ones in parts of this
 * size (R2's multipart upload needs at least 5 MiB a part but the last).
 * Each request then stays far inside a Worker's memory and body limits.
 */
export const CLOUD_PART_BYTES = 8 * 1024 * 1024;

/** A project's document is a few kilobytes; a megabyte is a generous ceiling and inside D1's row limit. */
export const CLOUD_MAX_DOCUMENT_BYTES = 1024 * 1024;

/** A lower-case hex SHA-256. */
export const HASH_PATTERN = /^[0-9a-f]{64}$/;

/** A project id as the studio makes them, and nothing that could become a path. */
export const PROJECT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isMediaKind(value: unknown): value is MediaKind {
  return value === 'image' || value === 'video' || value === 'audio';
}

/** Whether a file of this kind, type and size may be stored. */
export function mediaAllowed(kind: MediaKind, type: string, bytes: number): boolean {
  const rule = CLOUD_MEDIA_RULES[kind];
  return rule.types.includes(type.toLowerCase()) && Number.isInteger(bytes) && bytes > 0 && bytes <= rule.maxBytes;
}

/**
 * The type to store a blob as. Browsers often leave a photo's type empty,
 * or say `application/octet-stream`; the name's ending says what it is then.
 * Null when it is none of the kinds the studio takes.
 */
export function cloudTypeOf(kind: MediaKind, type: string, name: string): string | null {
  const given = type.toLowerCase().split(';')[0]?.trim() ?? '';
  if (CLOUD_MEDIA_RULES[kind].types.includes(given)) return given;
  const ending = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  const byEnding: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif',
    mp4: 'video/mp4', m4v: 'video/mp4', webm: kind === 'audio' ? 'audio/webm' : 'video/webm', mov: 'video/quicktime',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  };
  const guessed = byEnding[ending];
  return guessed !== undefined && CLOUD_MEDIA_RULES[kind].types.includes(guessed) ? guessed : null;
}

/** One media file a saved document refers to: the studio's id for it, and where its bytes are. */
export type CloudMediaRef = {
  readonly id: string;
  readonly hash: string;
  readonly kind: MediaKind;
  readonly name: string;
  readonly type: string;
};

/** A project as the API lists it. */
export type CloudProjectSummary = {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: number;
  readonly size: number;
  readonly currentVersion: number;
  /** When the owner starred it (D-219), or null. Absent from a server older than stars. */
  readonly starredAt?: number | null;
  /** Its kind and shape (D-221), absent or null when the account does not know them yet. */
  readonly mode?: DesignLook['mode'];
  readonly aspect?: DesignLook['aspect'];
  /** Its picture's SHA-256 (D-221), null until one has arrived: `picturePath` fetches it. */
  readonly picture?: string | null;
};

export type CloudVersionSummary = {
  readonly version: number;
  readonly createdAt: number;
  readonly kind: 'save' | 'conflict' | 'restore';
  readonly name: string;
  readonly size: number;
  readonly current: boolean;
  /** Who saved it (D-202), or null for a version saved before that was recorded. */
  readonly savedBy?: string | null;
  readonly savedByName?: string | null;
};

/** A saved document, as sent and as fetched. */
export type CloudDocument = {
  readonly schemaVersion: number;
  readonly project: unknown;
  readonly media: readonly CloudMediaRef[];
};

export type CloudUsage = {
  readonly usedBytes: number;
  readonly limitBytes: number;
  readonly canUpload: boolean;
  readonly canRead: boolean;
  readonly versionsKept: number;
};
