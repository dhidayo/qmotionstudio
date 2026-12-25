import { describe, expect, it, vi } from 'vitest';
import { IN_DESIGN_ADDED, IN_DESIGN_FAILED, attachmentFile, designAccepts } from './inDesign';
import { attachmentUrl, type Attachment } from './attachmentRules';

describe('which files the open design takes (D-237)', () => {
  const image = { video: false, customMedia: true, viewOnly: false } as const;
  const video = { video: true, customMedia: true, viewOnly: false } as const;

  it('takes a picture in any design, as + Photos does', () => {
    expect(designAccepts('image', image)).toBe(true);
    expect(designAccepts('image', video)).toBe(true);
  });

  it('takes a clip only in a video, and only where + Video clip is allowed', () => {
    expect(designAccepts('video', image)).toBe(false);
    expect(designAccepts('video', video)).toBe(true);
    expect(designAccepts('video', { ...video, customMedia: false })).toBe(false);
  });

  it('takes a sound only in a video, which is where sound plays', () => {
    expect(designAccepts('audio', image)).toBe(false);
    expect(designAccepts('audio', video)).toBe(true);
    expect(designAccepts('audio', { ...video, customMedia: false })).toBe(true);
  });

  it('takes nothing from someone who may only view the design', () => {
    for (const kind of ['image', 'video', 'audio'] as const) expect(designAccepts(kind, { ...video, viewOnly: true })).toBe(false);
  });
});

describe('reading a file to use (D-237)', () => {
  const attachment: Attachment = { id: 'att_1', name: 'logo.png', type: 'image/png', bytes: 4 };

  it('reads it with the session, as a File with its name and checked type', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'Content-Type': 'application/octet-stream' } })));
    const file = await attachmentFile(attachment, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(attachmentUrl('att_1'), { credentials: 'same-origin' });
    expect(file?.name).toBe('logo.png');
    expect(file?.type).toBe('image/png');
    expect(file?.size).toBe(4);
  });

  it('gives null when the file cannot be read, so the person is told in plain words', async () => {
    expect(await attachmentFile(attachment, (() => Promise.resolve(new Response('', { status: 404 }))))).toBeNull();
    expect(await attachmentFile(attachment, (() => Promise.reject(new Error('offline'))))).toBeNull();
  });

  it('says what happened in plain words', () => {
    expect(IN_DESIGN_ADDED).toBe('Added to your design.');
    expect(IN_DESIGN_FAILED).toBe('That file could not be added. Try saving it and adding it from your device.');
  });
});
