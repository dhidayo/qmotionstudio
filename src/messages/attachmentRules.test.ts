import { describe, expect, it } from 'vitest';
import { ATTACHMENT_ACCEPT, attachmentProblem, attachmentUrl, cleanFileName, fileSize, sniffType } from './attachmentRules';

/** D-234: what may be attached is told by the file's own bytes; names are made safe to show and save. */

const bytes = (...parts: (number[] | string)[]): Uint8Array => {
  const out: number[] = [];
  for (const part of parts) out.push(...(typeof part === 'string' ? Array.from(part, (c) => c.charCodeAt(0)) : part));
  while (out.length < 16) out.push(0);
  return new Uint8Array(out);
};

describe('telling a file by its bytes', () => {
  it('knows pictures, clips and sound', () => {
    expect(sniffType(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffType(bytes([0x89], 'PNG'))).toBe('image/png');
    expect(sniffType(bytes('GIF89a'))).toBe('image/gif');
    expect(sniffType(bytes('RIFF', [0, 0, 0, 0], 'WEBP'))).toBe('image/webp');
    expect(sniffType(bytes('RIFF', [0, 0, 0, 0], 'WAVE'))).toBe('audio/wav');
    expect(sniffType(bytes([0x1a, 0x45, 0xdf, 0xa3]))).toBe('video/webm');
    expect(sniffType(bytes([0, 0, 0, 0x20], 'ftypisom'))).toBe('video/mp4');
    expect(sniffType(bytes([0, 0, 0, 0x14], 'ftypqt  '))).toBe('video/quicktime');
    expect(sniffType(bytes([0, 0, 0, 0x20], 'ftypM4A '))).toBe('audio/mp4');
    expect(sniffType(bytes('ID3'))).toBe('audio/mpeg');
  });

  it('turns away anything that could run in a browser, and files too short to tell', () => {
    expect(sniffType(bytes('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
    expect(sniffType(bytes('<!DOCTYPE html><html>'))).toBeNull();
    expect(sniffType(bytes('%PDF-1.7'))).toBeNull();
    expect(sniffType(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(ATTACHMENT_ACCEPT).not.toContain('svg');
  });
});

describe('names, sizes and limits', () => {
  it('keeps a name safe to show and save', () => {
    expect(cleanFileName('C:\\Users\\ada\\Pictures\\menu.png')).toBe('menu.png');
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('a<b>"c"|d?.png')).toBe('abcd.png');
    expect(cleanFileName('   ')).toBe('file');
    expect(cleanFileName('x'.repeat(300))).toHaveLength(120);
  });

  it('says sizes plainly', () => {
    expect(fileSize(500)).toBe('1 KB');
    expect(fileSize(2.4 * 1024 * 1024)).toBe('2.4 MB');
  });

  it('says why a file cannot go, before it is sent', () => {
    expect(attachmentProblem({ name: 'logo.svg', type: 'image/svg+xml', size: 10 })).toMatch(/cannot be attached/);
    expect(attachmentProblem({ name: 'big.jpg', type: 'image/jpeg', size: 16 * 1024 * 1024 })).toMatch(/larger than 15 MB/);
    expect(attachmentProblem({ name: 'clip.mp4', type: 'video/mp4', size: 40 * 1024 * 1024 })).toBeNull();
  });

  it('reads and saves through the team’s own address', () => {
    expect(attachmentUrl('abc')).toBe('/api/team/attachments/abc');
    expect(attachmentUrl('abc', true)).toBe('/api/team/attachments/abc?download=1');
  });
});
