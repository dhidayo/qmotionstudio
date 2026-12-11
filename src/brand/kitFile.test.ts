import { describe, expect, it } from 'vitest';
import { BRAND, FORMERLY } from '@/brand';
import { DEFAULT_LOGO } from '@/document/defaults';
import { emptyKit, type BrandKit } from './kit';
import { MAX_KIT_FILE_BYTES, MAX_KIT_LOGO_BYTES, kitFileName, readKitFile, writeKitFile } from './kitFile';

const kit: BrandKit = {
  ...emptyKit('Acme Co.', 10),
  id: 'kit_a',
  colours: ['#0b3d2e', '#f4efe6'],
  roles: { accent: '#f4efe6' },
  fontHeadline: 'sys:georgia',
  logo: { ...DEFAULT_LOGO, mediaId: 'upload:logo', placement: 'topLeft' },
  handle: '@acme',
};
const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])], { type: 'image/png' });

const file = (value: unknown): Blob => new Blob([typeof value === 'string' ? value : JSON.stringify(value)], { type: 'application/json' });

async function written(): Promise<Record<string, unknown>> {
  return JSON.parse(await (await writeKitFile(kit, { name: 'logo.png', blob: png })).text()) as Record<string, unknown>;
}

describe('a kit file (D-196)', () => {
  it('carries the kit and its logo to another device, as a new kit there', async () => {
    const blob = await writeKitFile(kit, { name: 'logo.png', blob: png });
    const read = await readKitFile(blob, 99);
    expect(read.kit).toEqual({ ...kit, id: read.kit.id, createdAt: 99, updatedAt: 99 });
    expect(read.kit.id).not.toBe(kit.id);
    expect(read.logo?.name).toBe('logo.png');
    expect(read.logo?.blob.type).toBe('image/png');
    expect(new Uint8Array(await (read.logo?.blob ?? new Blob()).arrayBuffer())).toEqual(new Uint8Array(await png.arrayBuffer()));
  });

  it('is small: a kit without a logo is well under a kilobyte', async () => {
    const blob = await writeKitFile({ ...kit, logo: null }, null);
    expect(blob.size).toBeLessThan(1024);
    expect((await readKitFile(blob)).logo).toBeNull();
  });

  it('keeps a kit whose file lost its logo, without one', async () => {
    const value = await written();
    const read = await readKitFile(file({ ...value, logo: null }));
    expect(read.kit.logo).toBeNull();
  });

  it('refuses to write a logo it could not read back', async () => {
    await expect(writeKitFile(kit, { name: 'x.svg', blob: new Blob(['<svg/>'], { type: 'image/svg+xml' }) })).rejects.toThrow(/PNG/);
    await expect(writeKitFile(kit, { name: 'x.png', blob: new Blob([new Uint8Array(MAX_KIT_LOGO_BYTES + 1)], { type: 'image/png' }) })).rejects.toThrow(/too large/);
  });

  it.each([
    ['not JSON', () => Promise.resolve(file('PK\u0003\u0004 zip'))],
    ['JSON that is not a kit', () => Promise.resolve(file({ hello: 'world' }))],
    ['another app’s format', async () => file({ ...(await written()), format: 'something-else' })],
    ['a newer version', async () => file({ ...(await written()), version: 2 })],
    ['a malformed kit', async () => file({ ...(await written()), kit: { ...kit, colours: ['blue'] } })],
    ['a kit with a font this app lacks', async () => file({ ...(await written()), kit: { ...kit, fontBody: 'Papyrus' } })],
    ['a logo that is not a picture', async () => file({ ...(await written()), logo: { name: 'x', type: 'text/html', data: 'PGgxPg==' } })],
    ['a logo that is not base64', async () => file({ ...(await written()), logo: { name: 'x', type: 'image/png', data: '***' } })],
    ['an oversized file', () => Promise.resolve(new Blob([new Uint8Array(MAX_KIT_FILE_BYTES + 1)]))],
  ])('refuses %s with a reason', async (_what, make) => {
    await expect(readKitFile(await make())).rejects.toThrow(/./);
  });

  it('names the file after the kit', () => {
    expect(kitFileName('Acme Co.')).toBe(`acme-co${BRAND.kitFile.extension}`);
    expect(kitFileName('  ')).toBe(`brand-kit${BRAND.kitFile.extension}`);
  });

  it('writes the current format, and opens a kit saved under the former name (D-198)', async () => {
    expect((await written()).format).toBe(BRAND.kitFile.format);
    expect(BRAND.kitFile.acceptedExtensions[0]).toBe(BRAND.kitFile.extension);
    expect(BRAND.kitFile.acceptedExtensions).toContain(FORMERLY.kitExtension);
    expect(BRAND.kitFile.acceptedFormats).toContain(FORMERLY.kitFormat);
    for (const format of BRAND.kitFile.acceptedFormats) {
      const read = await readKitFile(file({ ...(await written()), format }), 5);
      expect(read.kit.name).toBe(kit.name);
    }
  });
});
