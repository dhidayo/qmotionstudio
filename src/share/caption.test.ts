import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/document/types';
import { composeCaption, designWords, hashtagsFrom, rememberedShare, rememberShare } from './caption';

describe('hashtags', () => {
  it('one per word, with or without #, each once', () => {
    expect(hashtagsFrom('launch, #NewIn summer  #launch')).toEqual(['#launch', '#NewIn', '#summer']);
    expect(hashtagsFrom('#café_2026!')).toEqual(['#café_2026']);
    expect(hashtagsFrom('  ,, # ')).toEqual([]);
  });

  it('come after the caption, a blank line between', () => {
    expect(composeCaption('Out now. ', ['#a', '#b'])).toBe('Out now.\n\n#a #b');
    expect(composeCaption('', ['#a'])).toBe('#a');
    expect(composeCaption('Just words', [])).toBe('Just words');
  });
});

describe('the design’s own words', () => {
  const project = {
    scenes: [
      { inputs: { texts: { headline: 'Summer  sale', sub: '' } } },
      { inputs: { texts: { headline: 'Summer sale', cta: 'Shop now' } } },
    ],
    overlays: [
      { startMs: 2_000, content: { kind: 'text', text: 'Last' } },
      { startMs: 0, content: { kind: 'shape' } },
      { startMs: 500, content: { kind: 'text', text: 'First' } },
    ],
  } as unknown as Project;

  it('typed words, each once, scenes then layers in time order', () => {
    expect(designWords(project)).toBe('Summer sale\nShop now\nFirst\nLast');
  });
});

describe('remembered on this device', () => {
  // Vitest runs in node, which has no localStorage: a small one of our own.
  beforeEach(() => {
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => { items.set(key, value); },
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('a browser without storage remembers nothing and does not fail', () => {
    vi.unstubAllGlobals();
    expect(() => { rememberShare('a', { target: 'x', hashtags: '' }); }).not.toThrow();
    expect(rememberedShare('a')).toEqual({ target: null, hashtags: '' });
  });

  it('per design; nothing for a design never shared', () => {
    rememberShare('a', { target: 'x', hashtags: '#one' });
    expect(rememberedShare('a')).toEqual({ target: 'x', hashtags: '#one' });
    expect(rememberedShare('b')).toEqual({ target: null, hashtags: '' });
  });

  it('ignores what it does not recognise', () => {
    localStorage.setItem('ms.share', JSON.stringify({ a: { target: 'myspace', hashtags: 3 } }));
    expect(rememberedShare('a')).toEqual({ target: null, hashtags: '' });
    localStorage.setItem('ms.share', 'not json');
    expect(rememberedShare('a')).toEqual({ target: null, hashtags: '' });
  });

  it('keeps the 50 most recent designs', () => {
    for (let i = 0; i < 55; i++) rememberShare(`p${i}`, { target: 'x', hashtags: '' }, 1_000 + i);
    const kept = Object.keys(JSON.parse(localStorage.getItem('ms.share') ?? '{}') as object);
    expect(kept).toHaveLength(50);
    expect(kept).not.toContain('p0');
    expect(kept).toContain('p54');
  });
});
