import { PALETTE_ROLES, type Palette, type PaletteRole } from '@/core/types';
import { luminance } from '@/core/render/paint';
import { DEFAULT_LOGO } from '@/document/defaults';
import type { Brand, FontId, LockupPosition, LogoPlacement, LogoSettings } from '@/document/types';
import { SYSTEM_FONTS } from '@/fonts/registry';

/**
 * A brand kit (D-196): a name, a logo, up to six colours, a heading and a body
 * font, and the handle that goes beside the logo — saved once and put on any
 * design.
 *
 * Plain data, so it can be written to browser storage, put in a file and,
 * later, synced to an account as it is: an id that never changes, and
 * `updatedAt` so two copies can be told apart by which is newer. The logo is a
 * media id, as in a project (§5): its picture lives in the media store with
 * every other photo, never in the record.
 *
 * The project's own types are reused: the colours resolve to a `Palette`, the
 * fonts are `FontId`s, the logo is `LogoSettings`, and `kitBrand` gives the
 * project's `Brand` record.
 */
export type BrandKit = {
  readonly id: string;
  readonly name: string;
  /** The brand's colours, one to six, as #rrggbb, in the person's order. */
  readonly colours: readonly string[];
  /**
   * Where colours go, for the roles the person chose themselves. A role left
   * out is worked out from `colours` (`derivePalette`), so editing a colour
   * moves everything that follows it.
   */
  readonly roles: Partial<Palette>;
  readonly fontHeadline: FontId;
  readonly fontBody: FontId;
  /** Where and how big the logo sits, as a design's logo does; null for none. */
  readonly logo: LogoSettings | null;
  /** Words beside the logo — a handle, a site, a name. Empty for none. */
  readonly handle: string;
  readonly createdAt: number;
  readonly updatedAt: number;
};

export const MAX_KIT_COLOURS = 6;
export const MAX_KIT_NAME = 40;
export const MAX_KIT_HANDLE = 40;

/**
 * The fonts a kit can use: the app's own two and the ones every device has.
 * Uploaded fonts stay on the device they were added on, so a kit that names
 * one would arrive elsewhere in a fallback face; they are left out.
 */
export const KIT_FONTS: readonly FontId[] = ['headline', 'body', ...SYSTEM_FONTS.map((font) => font.id)];

const HEX = /^#[0-9a-f]{6}$/;
const WHITE = '#ffffff';
const NEAR_BLACK = '#141418';

/** #RGB or #RRGGBB, any case, as #rrggbb; null for anything else. */
export function normaliseColour(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const hex = value.trim().toLowerCase();
  if (HEX.test(hex)) return hex;
  if (/^#[0-9a-f]{3}$/.test(hex)) return hex.replace(/[0-9a-f]/g, (c) => c + c);
  return null;
}

/** WCAG contrast ratio of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** A colour `amount` of the way from `a` to `b`. */
export function mixColours(a: string, b: string, amount: number): string {
  const channel = (hex: string, i: number): number => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const from = normaliseColour(a) ?? NEAR_BLACK;
  const to = normaliseColour(b) ?? WHITE;
  return `#${[0, 1, 2]
    .map((i) => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * amount).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** How colourful a colour is: its chroma, 0 for a grey, 1 for a pure hue. */
function chroma(hex: string): number {
  const values = [0, 1, 2].map((i) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255);
  return Math.max(...values) - Math.min(...values);
}

/**
 * The design's five colours worked out from the brand's (D-196), so a kit of
 * one colour already gives a readable design:
 *
 *   Background       the first colour
 *   Text             the brand colour that reads best on it, at 4.5:1 or
 *                    more; otherwise white or near-black, whichever reads
 *   Accent           the most colourful of the others
 *   Cards, panels    another of the brand's colours, else the background
 *                    a step towards the text
 *   Secondary text   the text a third of the way to the background
 */
export function derivePalette(colours: readonly string[]): Palette {
  const list = colours.map(normaliseColour).filter((c): c is string => c !== null);
  const bg = list[0] ?? NEAR_BLACK;
  const rest = list.slice(1);

  const readable = rest
    .map((colour) => ({ colour, ratio: contrast(colour, bg) }))
    .filter((c) => c.ratio >= 4.5)
    .sort((a, b) => b.ratio - a.ratio)[0];
  const ink = readable?.colour ?? (contrast(WHITE, bg) >= contrast(NEAR_BLACK, bg) ? WHITE : NEAR_BLACK);

  const others = rest.filter((c) => c !== ink);
  const accent = [...others].sort((a, b) => chroma(b) - chroma(a))[0] ?? (rest.length > 0 ? ink : mixColours(bg, ink, 0.35));
  const surface = others.find((c) => c !== accent) ?? mixColours(bg, ink, 0.1);

  return { bg, surface, ink, inkMuted: mixColours(ink, bg, 0.32), accent };
}

/** The colours a kit puts on a design: the roles chosen, the rest worked out. */
export function kitPalette(kit: Pick<BrandKit, 'colours' | 'roles'>): Palette {
  return { ...derivePalette(kit.colours), ...kit.roles };
}

/** The kit as the project's own brand record (§5's `Brand`). */
export function kitBrand(kit: BrandKit): Brand {
  return {
    logo: kit.logo?.mediaId ? { mediaId: kit.logo.mediaId } : null,
    palette: kitPalette(kit),
    fontHeadline: kit.fontHeadline,
    fontBody: kit.fontBody,
  };
}

/** A new kit's id: unique without a server, as a project's is. */
export function newKitId(): string {
  return `kit_${globalThis.crypto.randomUUID().slice(0, 13).replace(/-/g, '')}`;
}

export function emptyKit(name = 'My brand', now = Date.now()): BrandKit {
  return {
    id: newKitId(),
    name,
    colours: ['#1c1b1a', '#f6f5f3', '#ad4824'],
    roles: {},
    fontHeadline: 'headline',
    fontBody: 'body',
    logo: null,
    handle: '',
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * A kit started from a design's colours and logo: its five colours, each in
 * the role it has there.
 */
export function kitFromDesign(palette: Palette, logo: LogoSettings | null, name: string, now = Date.now()): BrandKit {
  const colours = [...new Set([palette.bg, palette.ink, palette.accent, palette.surface].map(normaliseColour).filter((c): c is string => c !== null))];
  const roles: Partial<Palette> = {};
  for (const role of PALETTE_ROLES) {
    const colour = normaliseColour(palette[role]);
    if (colour !== null) roles[role] = colour;
  }
  return {
    ...emptyKit(name, now),
    colours,
    roles,
    logo: logo?.mediaId ? logo : null,
  };
}

/** A colour changed in the kit: every role that was that colour follows it. */
export function recolour(kit: BrandKit, index: number, colour: string): BrandKit {
  const next = normaliseColour(colour);
  const before = kit.colours[index];
  if (next === null || before === undefined || next === before) return kit;
  const roles: Partial<Palette> = {};
  for (const [role, value] of Object.entries(kit.roles) as [PaletteRole, string][]) roles[role] = value === before ? next : value;
  return { ...kit, colours: kit.colours.map((c, i) => (i === index ? next : c)), roles };
}

/** A colour taken out: roles that used it go back to being worked out. */
export function removeColour(kit: BrandKit, index: number): BrandKit {
  const gone = kit.colours[index];
  if (gone === undefined || kit.colours.length <= 1) return kit;
  const colours = kit.colours.filter((_, i) => i !== index);
  const roles: Partial<Palette> = {};
  for (const [role, value] of Object.entries(kit.roles) as [PaletteRole, string][]) {
    if (value !== gone || colours.includes(value)) roles[role] = value;
  }
  return { ...kit, colours, roles };
}

// ── Checking a kit that came from storage or a file ────────────────────────

export type KitCheck = { readonly ok: true; readonly kit: BrandKit } | { readonly ok: false; readonly reason: string };

const PLACEMENTS: readonly LogoPlacement[] = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight', 'center', 'free'];
const LOCKUPS: readonly LockupPosition[] = ['below', 'above', 'right', 'left'];

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

function checkLogo(value: unknown): LogoSettings | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || typeof value.mediaId !== 'string' || !/^[\w:.-]{1,120}$/.test(value.mediaId)) return undefined;
  const logo: LogoSettings = {
    ...DEFAULT_LOGO,
    mediaId: value.mediaId,
    ...(finite(value.sizePct, 1, 100) ? { sizePct: value.sizePct } : {}),
    ...(PLACEMENTS.includes(value.placement as LogoPlacement) ? { placement: value.placement as LogoPlacement } : {}),
    ...(finite(value.x, 0, 1) ? { x: value.x } : {}),
    ...(finite(value.y, 0, 1) ? { y: value.y } : {}),
    ...(finite(value.opacity, 0, 1) ? { opacity: value.opacity } : {}),
    ...(typeof value.lockup === 'boolean' ? { lockup: value.lockup } : {}),
    ...(typeof value.lockupText === 'string' && value.lockupText.length <= 80 ? { lockupText: value.lockupText } : {}),
    ...(LOCKUPS.includes(value.lockupPosition as LockupPosition) ? { lockupPosition: value.lockupPosition as LockupPosition } : {}),
    ...(finite(value.lockupSizePct, 5, 200) ? { lockupSizePct: value.lockupSizePct } : {}),
    ...(typeof value.lockupColor === 'string' && (value.lockupColor === '' || normaliseColour(value.lockupColor) !== null) ? { lockupColor: value.lockupColor } : {}),
  };
  return logo;
}

/**
 * A kit from anywhere — storage, a file, later an account — checked field by
 * field. Anything malformed is refused with a reason, never half-used.
 */
export function checkKit(value: unknown): KitCheck {
  const no = (reason: string): KitCheck => ({ ok: false, reason });
  if (!isRecord(value)) return no('The kit is not readable.');
  if (typeof value.id !== 'string' || !/^[\w-]{1,64}$/.test(value.id)) return no('The kit has no usable id.');
  if (typeof value.name !== 'string' || value.name.trim().length === 0 || value.name.length > MAX_KIT_NAME) return no('The kit’s name is missing or too long.');
  if (!Array.isArray(value.colours) || value.colours.length < 1 || value.colours.length > MAX_KIT_COLOURS) return no(`A kit has one to ${MAX_KIT_COLOURS} colours.`);
  const colours = (value.colours as unknown[]).map(normaliseColour);
  if (colours.some((c) => c === null)) return no('One of the kit’s colours is not a colour.');
  if (!isRecord(value.roles)) return no('The kit’s colour roles are not readable.');
  const roles: Partial<Palette> = {};
  for (const [role, colour] of Object.entries(value.roles)) {
    const hex = normaliseColour(colour);
    if (!PALETTE_ROLES.includes(role as PaletteRole) || hex === null) return no('One of the kit’s colour roles is not readable.');
    roles[role as PaletteRole] = hex;
  }
  if (typeof value.fontHeadline !== 'string' || !KIT_FONTS.includes(value.fontHeadline)) return no('The kit’s heading font is not one this app has.');
  if (typeof value.fontBody !== 'string' || !KIT_FONTS.includes(value.fontBody)) return no('The kit’s body font is not one this app has.');
  const logo = checkLogo(value.logo);
  if (logo === undefined) return no('The kit’s logo is not readable.');
  if (typeof value.handle !== 'string' || value.handle.length > MAX_KIT_HANDLE) return no('The kit’s handle is too long.');
  if (!finite(value.createdAt, 0, Number.MAX_SAFE_INTEGER) || !finite(value.updatedAt, 0, Number.MAX_SAFE_INTEGER)) return no('The kit’s dates are not readable.');
  return {
    ok: true,
    kit: {
      id: value.id,
      name: value.name.trim(),
      colours: colours as string[],
      roles,
      fontHeadline: value.fontHeadline,
      fontBody: value.fontBody,
      logo,
      handle: value.handle,
      createdAt: value.createdAt,
      updatedAt: value.updatedAt,
    },
  };
}
