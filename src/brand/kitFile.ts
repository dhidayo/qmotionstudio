import { BRAND } from '@/brand';
import { checkKit, newKitId, type BrandKit } from './kit';

/**
 * A brand kit as one small file (D-196), so it can move to another device or
 * a colleague before accounts can carry it: a file of JSON holding the kit
 * and, when it has one, its logo's picture. Its extension and the format id
 * inside it come from src/brand.ts (D-198): a file saved under any extension
 * or format the app has used still opens.
 *
 * The file comes from anywhere, so everything in it is checked before any of
 * it is used: its size, its kind, every field of the kit (`checkKit`), and
 * the logo's type and size. Anything wrong refuses the whole file with a
 * reason.
 */
export const KIT_FILE_EXTENSION = BRAND.kitFile.extension;
export const KIT_FILE_ACCEPT = [...BRAND.kitFile.acceptedExtensions, 'application/json'].join(',');
const FORMAT = BRAND.kitFile.format;

/** The largest logo a kit file carries: a logo is a small picture. */
export const MAX_KIT_LOGO_BYTES = 4 * 1024 * 1024;
/** The largest kit file read at all: the logo, in base64, and a little JSON. */
export const MAX_KIT_FILE_BYTES = Math.ceil(MAX_KIT_LOGO_BYTES * 4 / 3) + 64 * 1024;

const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'] as const;

type KitFile = {
  readonly format: string;
  readonly version: 1;
  readonly kit: BrandKit;
  readonly logo: { readonly name: string; readonly type: string; readonly data: string } | null;
};

export type KitLogo = { readonly name: string; readonly blob: Blob };

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(data: string): Uint8Array | null {
  try {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export async function writeKitFile(kit: BrandKit, logo: KitLogo | null): Promise<Blob> {
  const type = logo && (LOGO_TYPES as readonly string[]).includes(logo.blob.type) ? logo.blob.type : null;
  if (logo && type === null) throw new Error('This logo’s kind of picture cannot go in a kit file. Use a PNG, JPEG or WebP logo.');
  if (logo && logo.blob.size > MAX_KIT_LOGO_BYTES) throw new Error('This logo is too large for a kit file (over 4 MB). Use a smaller picture.');
  const file: KitFile = {
    format: FORMAT,
    version: 1,
    kit,
    logo: logo && type ? { name: logo.name, type, data: toBase64(new Uint8Array(await logo.blob.arrayBuffer())) } : null,
  };
  return new Blob([JSON.stringify(file)], { type: 'application/json' });
}

function isAcceptedFormat(format: unknown): boolean {
  return typeof format === 'string' && BRAND.kitFile.acceptedFormats.includes(format);
}

export type ReadKit = { readonly kit: BrandKit; readonly logo: KitLogo | null };

/**
 * Reads a kit file. The kit comes back with a new id, so importing never
 * overwrites a kit already here; the caller gives its logo a media id.
 */
export async function readKitFile(file: Blob, now = Date.now()): Promise<ReadKit> {
  if (file.size > MAX_KIT_FILE_BYTES) throw new Error('That file is too large to be a brand kit.');
  let value: unknown;
  try {
    value = JSON.parse(await file.text());
  } catch {
    throw new Error(`That file is not a ${BRAND.name} brand kit.`);
  }
  if (typeof value !== 'object' || value === null || !isAcceptedFormat((value as { format?: unknown }).format)) {
    throw new Error(`That file is not a ${BRAND.name} brand kit.`);
  }
  const record = value as Record<string, unknown>;
  if (record.version !== 1) throw new Error('That brand kit was made by a newer version of the app.');
  const checked = checkKit(record.kit);
  if (!checked.ok) throw new Error(`That brand kit is damaged. ${checked.reason}`);

  let logo: KitLogo | null = null;
  const rawLogo = record.logo;
  if (rawLogo !== null && rawLogo !== undefined) {
    const item = rawLogo as Record<string, unknown>;
    if (typeof item.name !== 'string' || typeof item.type !== 'string' || typeof item.data !== 'string' || !(LOGO_TYPES as readonly string[]).includes(item.type)) {
      throw new Error('That brand kit’s logo is not a picture this app reads.');
    }
    const bytes = fromBase64(item.data);
    if (bytes === null || bytes.length === 0) throw new Error('That brand kit’s logo is damaged.');
    if (bytes.length > MAX_KIT_LOGO_BYTES) throw new Error('That brand kit’s logo is too large.');
    logo = { name: item.name.slice(0, 120), blob: new Blob([bytes as BlobPart], { type: item.type }) };
  }
  if (checked.kit.logo !== null && logo === null) {
    // The kit names a logo the file does not carry: kept without one rather than pointing at nothing.
    return { kit: { ...checked.kit, id: newKitId(), logo: null, createdAt: now, updatedAt: now }, logo: null };
  }
  return { kit: { ...checked.kit, id: newKitId(), createdAt: now, updatedAt: now }, logo };
}

/** "Spring Co." → "spring-co" and the kit file extension. */
export function kitFileName(name: string): string {
  const stem = name.trim().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-').toLowerCase();
  return `${stem.length > 0 ? stem : 'brand-kit'}${KIT_FILE_EXTENSION}`;
}
