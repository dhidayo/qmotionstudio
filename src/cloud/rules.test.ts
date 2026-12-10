import { describe, expect, it } from 'vitest';
import { ACCEPTED_AUDIO_TYPES, MAX_AUDIO_BYTES } from '@/media/audio/decode';
import { ACCEPTED_VIDEO_TYPES, MAX_VIDEO_BYTES } from '@/media/video/decode';
import { ACCEPTED_TYPES } from '@/media/image/decode';
import { CLOUD_MEDIA_RULES, cloudTypeOf, mediaAllowed } from './rules';

describe('cloud save rules (D-195)', () => {
  it('accept exactly what the studio’s decoders accept', () => {
    expect(CLOUD_MEDIA_RULES.video).toEqual({ types: [...ACCEPTED_VIDEO_TYPES], maxBytes: MAX_VIDEO_BYTES });
    expect(CLOUD_MEDIA_RULES.audio).toEqual({ types: [...ACCEPTED_AUDIO_TYPES], maxBytes: MAX_AUDIO_BYTES });
    for (const type of ACCEPTED_TYPES) expect(CLOUD_MEDIA_RULES.image.types).toContain(type);
  });

  it('check type and size', () => {
    expect(mediaAllowed('image', 'image/png', 10)).toBe(true);
    expect(mediaAllowed('image', 'video/mp4', 10)).toBe(false);
    expect(mediaAllowed('video', 'video/mp4', MAX_VIDEO_BYTES + 1)).toBe(false);
    expect(mediaAllowed('audio', 'audio/mpeg', 0)).toBe(false);
  });

  it('name a type from the file’s ending when the browser gives none', () => {
    expect(cloudTypeOf('image', '', 'IMG_0001.HEIC')).toBe('image/heic');
    expect(cloudTypeOf('image', 'image/jpeg', 'x')).toBe('image/jpeg');
    expect(cloudTypeOf('audio', 'application/octet-stream', 'song.webm')).toBe('audio/webm');
    expect(cloudTypeOf('image', '', 'notes.txt')).toBeNull();
  });
});
