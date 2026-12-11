import { describe, expect, it } from 'vitest';
import { BRAND } from '@/brand';
import { ASPECTS } from '@/core/types';
import { starterProject } from '@/state/starter';
import * as actions from '@/document/actions';
import type { Project } from '@/document/types';
import { IMAGE_PRESETS, matchingPreset } from './imagePresets';
import {
  captionLength, captionPlatformsFor, captionWarnings, FRAME_SIZES, SIZE_ORDER, sizeAvailability, sizedFileName,
} from './sizes';

const withDesign = (templateId: string, aspect: Project['aspect']): Project => {
  const base = starterProject('social', { aspect });
  return { ...base, scenes: base.scenes.map((scene) => ({ ...scene, templateId })) };
};

describe('every frame size (D-191)', () => {
  it('lists every shape once, each with its platforms', () => {
    expect([...SIZE_ORDER].sort()).toEqual([...ASPECTS].sort());
    for (const aspect of ASPECTS) expect(FRAME_SIZES[aspect].platforms.length).toBeGreaterThan(0);
    expect(FRAME_SIZES['9:16'].platforms).toContain('TikTok');
    expect(FRAME_SIZES['16:9'].platforms).toContain('YouTube');
  });

  it('follows the design: a shape it is not made for is unavailable, with its name', () => {
    // Card Stack is made for 1:1, 4:5, 9:16 and 4:3, not 16:9.
    const project = withDesign('depth-stack', '9:16');
    const wide = sizeAvailability(project, '16:9');
    expect(wide.available).toBe(false);
    if (!wide.available) expect(wide.reason).toBe('Card Stack is not made for this shape.');
    expect(sizeAvailability(project, '4:5').available).toBe(true);
  });

  it('always offers the shape being edited', () => {
    expect(sizeAvailability(withDesign('depth-stack', '16:9'), '16:9').available).toBe(true);
  });

  it('names each size by its shape', () => {
    expect(sizedFileName('My post!', '9:16', 'mp4')).toBe('my-post-9x16.mp4');
    expect(sizedFileName('', '4:5', 'webm')).toBe(`${BRAND.fileStem}-4x5.webm`);
  });

  it('matches a picture size in another shape without passing the plan', () => {
    const youtube = IMAGE_PRESETS['16:9'][0];
    const fourK = IMAGE_PRESETS['16:9'][2];
    if (!youtube || !fourK) throw new Error('presets moved');
    // A YouTube thumbnail has no twin in 9:16: the plan's first size is used.
    expect(matchingPreset('9:16', youtube, 1080).shortEdge).toBe(1080);
    // 4K on Pro is 4K in every shape; on Free it never is.
    expect(matchingPreset('1:1', fourK, 2160).shortEdge).toBe(2160);
    expect(matchingPreset('1:1', fourK, 1080).shortEdge).toBe(1080);
  });
});

describe('the caption (D-191)', () => {
  it('counts characters as people do', () => {
    expect(captionLength('café 👋🏽')).toBe(6);
  });

  it('warns only for the ticked sizes’ platforms, strictest first', () => {
    const long = 'a'.repeat(300);
    expect(captionPlatformsFor(['16:9', '9:16'])).toEqual(['X', 'Instagram', 'TikTok', 'LinkedIn']);
    expect(captionWarnings(long, ['16:9'])).toEqual([{ platform: 'X', limit: 280, over: 20 }]);
    expect(captionWarnings(long, ['9:16', '4:5'])).toEqual([]);
    expect(captionWarnings('a'.repeat(2_201), ['9:16']).map((w) => w.platform)).toEqual(['Instagram', 'TikTok']);
  });

  it('is saved with the project, and cleared when emptied', () => {
    const project = starterProject('social');
    const written = actions.setCaption('New drop on Friday').apply(project, actions.FIRST_SCENE);
    expect(written.caption).toBe('New drop on Friday');
    expect(actions.setCaption('New drop on Friday').apply(written, actions.FIRST_SCENE)).toBe(written);
    expect('caption' in actions.setCaption('').apply(written, actions.FIRST_SCENE)).toBe(false);
  });
});
