/**
 * Files attached to team messages and design comments (D-234), the rules the
 * page and the server share.
 *
 * "Attachments can be made here too … in case someone is sharing pictures or
 * media to use in designs. Attachment should also be allowable in comments
 * too as this is a media product that may need sharing of files."
 *
 * Pictures, video clips and sound, the kinds a design uses. Nothing that can
 * run in a browser (no SVG, HTML or PDF), and the type is read from the file's
 * own first bytes, never taken from its name or from what the browser says.
 * Files count towards the team's storage, as a design's media does.
 */

export const ATTACHMENTS_API = '/api/team/attachments';

/** At most this many files on one message or comment. */
export const ATTACHMENTS_MAX = 4;

export type AttachmentKind = 'image' | 'video' | 'audio';

const MB = 1024 * 1024;

/** The types accepted, what each is, and the largest file of each kind. */
export const ATTACHMENT_TYPES: Readonly<Record<string, AttachmentKind>> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'video/webm': 'video',
  'audio/mpeg': 'audio',
  'audio/mp4': 'audio',
  'audio/wav': 'audio',
};

export const ATTACHMENT_MAX_BYTES: Readonly<Record<AttachmentKind, number>> = {
  image: 15 * MB,
  video: 50 * MB,
  audio: 20 * MB,
};

/** The largest file of any kind: what an upload's body is capped at. */
export const ATTACHMENT_LARGEST = Math.max(...Object.values(ATTACHMENT_MAX_BYTES));

/** For the file picker's `accept`. */
export const ATTACHMENT_ACCEPT = Object.keys(ATTACHMENT_TYPES).join(',');

/** A file on a message or a comment, as the page sees it. */
export type Attachment = {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly bytes: number;
};

export function attachmentKind(type: string): AttachmentKind | null {
  return ATTACHMENT_TYPES[type] ?? null;
}

/** Where the page reads a file; `download` asks for it to be saved, not shown. */
export function attachmentUrl(id: string, download = false): string {
  return `${ATTACHMENTS_API}/${encodeURIComponent(id)}${download ? '?download=1' : ''}`;
}

/** Whether these ASCII letters are at `at`. */
function ascii(bytes: Uint8Array, at: number, text: string): boolean {
  for (let i = 0; i < text.length; i += 1) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
}

/**
 * What a file is, from its first bytes; null for anything not accepted. A
 * clip in the ISO family (MP4, QuickTime, M4A) is told apart by its brand.
 */
export function sniffType(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && ascii(bytes, 1, 'PNG')) return 'image/png';
  if (ascii(bytes, 0, 'GIF8')) return 'image/gif';
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) return 'image/webp';
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WAVE')) return 'audio/wav';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  if (ascii(bytes, 4, 'ftyp')) {
    const brand = String.fromCharCode(...bytes.slice(8, 12));
    if (brand === 'qt  ') return 'video/quicktime';
    if (brand.startsWith('M4A') || brand.startsWith('M4B')) return 'audio/mp4';
    return 'video/mp4';
  }
  if (ascii(bytes, 0, 'ID3')) return 'audio/mpeg';
  if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0) return 'audio/mpeg';
  return null;
}

/** A file's name as shown and saved: no folders, no control characters, at most 120 characters. */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const plain = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim();
  return (plain === '' ? 'file' : plain).slice(0, 120);
}

/** "2.4 MB", for a file's size beside its name. */
export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Why a file cannot be attached, or null when it can. Checked again, from the bytes, by the server. */
export function attachmentProblem(file: { readonly name: string; readonly type: string; readonly size: number }): string | null {
  const kind = attachmentKind(file.type);
  if (kind === null) return `“${cleanFileName(file.name)}” cannot be attached. Attach a picture (JPEG, PNG, WebP or GIF), a video (MP4, MOV or WebM) or a sound (MP3, M4A or WAV).`;
  const max = ATTACHMENT_MAX_BYTES[kind];
  if (file.size > max) return `“${cleanFileName(file.name)}” is larger than ${String(max / MB)} MB, the most for a ${kind === 'image' ? 'picture' : kind === 'video' ? 'video' : 'sound'}.`;
  return null;
}
