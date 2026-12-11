import { describe, expect, it } from 'vitest';
import { DEFAULT_LOGO } from '@/document/defaults';
import {
  MAX_KIT_COLOURS, checkKit, contrast, derivePalette, emptyKit, kitBrand, kitFromDesign, kitPalette,
  normaliseColour, recolour, removeColour, type BrandKit,
} from './kit';

const kit: BrandKit = { ...emptyKit('Acme', 5), id: 'kit_a', colours: ['#0b3d2e', '#f4efe6', '#e8b04b'] };

describe('colours', () => {
  it('reads #rgb and #rrggbb in any case, and nothing else', () => {
    expect(normaliseColour('#ABC')).toBe('#aabbcc');
    expect(normaliseColour(' #0B3D2E ')).toBe('#0b3d2e');
    expect(normaliseColour('red')).toBeNull();
    expect(normaliseColour('#12345')).toBeNull();
    expect(normaliseColour(7)).toBeNull();
  });

  it('works out a readable design from the brand’s colours', () => {
    const palette = derivePalette(kit.colours);
    expect(palette.bg).toBe('#0b3d2e');
    expect(palette.ink).toBe('#f4efe6');
    expect(palette.accent).toBe('#e8b04b');
    expect(contrast(palette.ink, palette.bg)).toBeGreaterThanOrEqual(4.5);
  });

  it('gives a one-colour kit readable text in white or near-black', () => {
    expect(derivePalette(['#ffd23f']).ink).toBe('#141418');
    expect(derivePalette(['#1d3fcf']).ink).toBe('#ffffff');
  });

  it('never picks a brand colour for text that does not read on the background', () => {
    const palette = derivePalette(['#ffffff', '#ffe680']);
    expect(contrast(palette.ink, palette.bg)).toBeGreaterThanOrEqual(4.5);
  });

  it('puts the roles the person chose over the worked-out ones', () => {
    expect(kitPalette({ ...kit, roles: { accent: '#f4efe6' } }).accent).toBe('#f4efe6');
  });

  it('moves a role with its colour when the colour is changed', () => {
    const chosen = { ...kit, roles: { accent: '#e8b04b' } };
    const next = recolour(chosen, 2, '#C53030');
    expect(next.colours[2]).toBe('#c53030');
    expect(next.roles.accent).toBe('#c53030');
    expect(recolour(chosen, 2, 'nope')).toBe(chosen);
  });

  it('lets a role go back to Auto when its colour is removed, and keeps at least one colour', () => {
    const chosen = { ...kit, roles: { accent: '#e8b04b', bg: '#0b3d2e' } };
    const next = removeColour(chosen, 2);
    expect(next.colours).toEqual(['#0b3d2e', '#f4efe6']);
    expect(next.roles).toEqual({ bg: '#0b3d2e' });
    const one = { ...kit, colours: ['#000000'] };
    expect(removeColour(one, 0)).toBe(one);
  });
});

describe('kits from designs and for projects', () => {
  it('starts a kit from a design with each colour in the role it had', () => {
    const palette = { bg: '#101014', surface: '#1d1d26', ink: '#f4f4f6', inkMuted: '#a0a0ae', accent: '#7c6cf5' };
    const made = kitFromDesign(palette, { ...DEFAULT_LOGO, mediaId: 'upload:x' }, 'Mine');
    expect(kitPalette(made)).toEqual(palette);
    expect(made.colours.length).toBeLessThanOrEqual(MAX_KIT_COLOURS);
    expect(made.logo?.mediaId).toBe('upload:x');
    expect(kitFromDesign(palette, DEFAULT_LOGO, 'Mine').logo).toBeNull();
  });

  it('gives the project’s own Brand record', () => {
    expect(kitBrand({ ...kit, logo: { ...DEFAULT_LOGO, mediaId: 'upload:l' } })).toEqual({
      logo: { mediaId: 'upload:l' }, palette: kitPalette(kit), fontHeadline: 'headline', fontBody: 'body',
    });
  });
});

describe('checkKit', () => {
  it('accepts a good kit as it is', () => {
    expect(checkKit(kit)).toEqual({ ok: true, kit });
  });

  it.each([
    ['not an object', 'kit'],
    ['no id', { ...kit, id: '' }],
    ['an id with odd characters', { ...kit, id: '../../x' }],
    ['no name', { ...kit, name: '  ' }],
    ['a name too long', { ...kit, name: 'x'.repeat(41) }],
    ['no colours', { ...kit, colours: [] }],
    ['seven colours', { ...kit, colours: Array.from({ length: 7 }, () => '#000000') }],
    ['a colour that is not one', { ...kit, colours: ['#000000', 'url(javascript:1)'] }],
    ['an unknown role', { ...kit, roles: { glow: '#ffffff' } }],
    ['a role that is not a colour', { ...kit, roles: { ink: 'white' } }],
    ['an unknown font', { ...kit, fontHeadline: 'Comic Sans' }],
    ['a device’s own uploaded font', { ...kit, fontBody: 'user:abc' }],
    ['a logo with no picture', { ...kit, logo: { sizePct: 10 } }],
    ['a handle too long', { ...kit, handle: 'x'.repeat(41) }],
    ['no dates', { ...kit, updatedAt: 'today' }],
  ])('refuses a kit with %s', (_what, value) => {
    expect(checkKit(value).ok).toBe(false);
  });

  it('keeps only the logo settings it understands', () => {
    const checked = checkKit({ ...kit, logo: { mediaId: 'upload:l', sizePct: 500, placement: 'everywhere', x: 0.2, extra: 1 } });
    if (!checked.ok) throw new Error(checked.reason);
    expect(checked.kit.logo).toEqual({ ...DEFAULT_LOGO, mediaId: 'upload:l', x: 0.2 });
  });
});
