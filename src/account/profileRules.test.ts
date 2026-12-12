import { describe, expect, it } from 'vitest';
import { AVATAR_MAX_BYTES, NAME_MAX, avatarKey, avatarSource, checkName, isAvatarType, sniffImage } from './profileRules';
import { coverSquare } from './profileApi';

const OURS = '/api/account/avatar/user_1/0123456789abcdef0123456789abcdef.webp';

describe('the display name (D-204)', () => {
  it('trims the name and keeps it', () => {
    expect(checkName('  Grace Example ')).toEqual({ ok: true, name: 'Grace Example' });
    expect(checkName('Zoë Ó Briain')).toEqual({ ok: true, name: 'Zoë Ó Briain' });
  });

  it('refuses an empty name, a name with control characters, and anything that is not text', () => {
    expect(checkName('')).toMatchObject({ ok: false, message: 'Type your name.' });
    expect(checkName('   ')).toMatchObject({ ok: false });
    expect(checkName('Grace\nExample')).toMatchObject({ ok: false });
    expect(checkName('Grace\u0000')).toMatchObject({ ok: false });
    expect(checkName('Grace\u0085')).toMatchObject({ ok: false });
    expect(checkName(42)).toMatchObject({ ok: false });
    expect(checkName(null)).toMatchObject({ ok: false });
  });

  it('allows 80 characters, counted as characters rather than code units', () => {
    expect(checkName('a'.repeat(NAME_MAX))).toMatchObject({ ok: true });
    expect(checkName('a'.repeat(NAME_MAX + 1))).toMatchObject({ ok: false, message: 'Your name can be at most 80 characters.' });
    expect(checkName('😀'.repeat(NAME_MAX))).toMatchObject({ ok: true });
  });
});

describe('the picture (D-204)', () => {
  it('knows the three kinds of picture it takes, and their size limit', () => {
    expect(['image/webp', 'image/png', 'image/jpeg'].every(isAvatarType)).toBe(true);
    expect(isAvatarType('image/gif')).toBe(false);
    expect(isAvatarType('image/svg+xml')).toBe(false);
    expect(AVATAR_MAX_BYTES).toBe(524_288);
  });

  it('tells a picture by its first bytes, not by what it claims', () => {
    expect(sniffImage(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(sniffImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    const webp = new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ');
    expect(sniffImage(webp)).toBe('image/webp');
    expect(sniffImage(new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WAVEfmt '))).toBeNull();
    expect(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
    expect(sniffImage(new TextEncoder().encode('GIF89a'))).toBeNull();
    expect(sniffImage(new Uint8Array(0))).toBeNull();
    expect(sniffImage(Uint8Array.from([0x89, 0x50]))).toBeNull();
  });

  it('shows only our own stored pictures and Google account pictures', () => {
    expect(avatarSource(OURS)).toBe(OURS);
    expect(avatarSource('https://lh3.googleusercontent.com/a/abc=s96-c')).toBe('https://lh3.googleusercontent.com/a/abc=s96-c');
    expect(avatarSource('https://example.test/me.png')).toBeNull();
    expect(avatarSource('javascript:alert(1)')).toBeNull();
    expect(avatarSource('/api/account/avatar/user_1/../../secret.webp')).toBeNull();
    expect(avatarSource('/api/account/avatar/user_1/0123456789abcdef0123456789abcdef.svg')).toBeNull();
    expect(avatarSource(null)).toBeNull();
    expect(avatarSource('')).toBeNull();
  });

  it('finds the stored object of our own pictures only', () => {
    expect(avatarKey(OURS)).toBe('avatars/user_1/0123456789abcdef0123456789abcdef.webp');
    expect(avatarKey('https://lh3.googleusercontent.com/a/abc')).toBeNull();
    expect(avatarKey(undefined)).toBeNull();
  });

  it('cuts the middle square from a picture of any shape', () => {
    expect(coverSquare(400, 300)).toEqual({ sx: 50, sy: 0, side: 300 });
    expect(coverSquare(300, 500)).toEqual({ sx: 0, sy: 100, side: 300 });
    expect(coverSquare(256, 256)).toEqual({ sx: 0, sy: 0, side: 256 });
    expect(coverSquare(0, 0)).toEqual({ sx: 0, sy: 0, side: 1 });
  });
});
