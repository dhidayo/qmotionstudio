import { describe, expect, it } from 'vitest';
import { FRAME_SIZES } from '@/export/sizes';
import {
  captionOver, directPosterFor, emailLink, isShareTargetId, SHARE_TARGETS, shapeAdvice, shareTarget, targetLink,
  stepsFor, whatsAppLink, xLength, xPostLink, type DirectPoster,
} from './targets';

const share = { text: 'New drop: café & co. #Launch', title: 'Spring post' };

describe('links', () => {
  it('X’s Post intent carries the words, encoded, and nothing else', () => {
    expect(xPostLink(share)).toBe('https://x.com/intent/tweet?text=New%20drop%3A%20caf%C3%A9%20%26%20co.%20%23Launch');
  });

  it('WhatsApp’s click to chat with no number', () => {
    expect(whatsAppLink({ text: 'Hi there', title: '' })).toBe('https://wa.me/?text=Hi%20there');
  });

  it('an email with the name as subject and the caption as body; empty parts left out', () => {
    expect(emailLink(share)).toBe('mailto:?subject=Spring%20post&body=New%20drop%3A%20caf%C3%A9%20%26%20co.%20%23Launch');
    expect(emailLink({ text: '', title: 'Only a name' })).toBe('mailto:?subject=Only%20a%20name');
    expect(emailLink({ text: '', title: ' ' })).toBe('mailto:');
  });

  it('no link carries tracking, and every web link is https', () => {
    for (const target of SHARE_TARGETS) {
      const link = targetLink(target, share);
      if (link === null) continue;
      expect(link).not.toMatch(/utm_|fbclid|gclid|ref=|source=/i);
      if (!link.startsWith('mailto:')) expect(link.startsWith('https://')).toBe(true);
    }
  });

  it('sites without a composer open their own home or upload page', () => {
    expect(targetLink(shareTarget('linkedin'), share)).toBe('https://www.linkedin.com/feed/');
    expect(targetLink(shareTarget('facebook'), share)).toBe('https://www.facebook.com/');
    expect(targetLink(shareTarget('instagram'), share)).toBe('https://www.instagram.com/');
    expect(targetLink(shareTarget('tiktok'), share)).toBe('https://www.tiktok.com/upload');
  });
});

describe('limits', () => {
  it('each platform’s limit', () => {
    expect(Object.fromEntries(SHARE_TARGETS.map((t) => [t.id, t.captionLimit]))).toEqual({
      instagram: 2_200, tiktok: 2_200, x: 280, linkedin: 3_000, facebook: null, whatsapp: null, email: null,
    });
  });

  it('X counts emoji and CJK as two and any web address as 23', () => {
    expect(xLength('hello')).toBe(5);
    expect(xLength('café')).toBe(4);
    expect(xLength('🎉')).toBe(2);
    expect(xLength('👍🏽')).toBe(2);
    expect(xLength('日本')).toBe(4);
    expect(xLength('see https://example.test/a/very/long/path/indeed')).toBe(4 + 23);
  });

  it('over the limit by how much, and never for a platform without one', () => {
    expect(captionOver(shareTarget('x'), 'a'.repeat(280))).toBe(0);
    expect(captionOver(shareTarget('x'), 'a'.repeat(279) + '🎉')).toBe(1);
    expect(captionOver(shareTarget('instagram'), 'a'.repeat(2_205))).toBe(5);
    expect(captionOver(shareTarget('whatsapp'), 'a'.repeat(100_000))).toBe(0);
  });
});

describe('shapes', () => {
  it('only shapes Export already makes', () => {
    for (const target of SHARE_TARGETS) for (const aspect of target.shapes) expect(FRAME_SIZES[aspect]).toBeDefined();
  });

  it('says which made shapes fit and which would suit better', () => {
    expect(shapeAdvice(shareTarget('tiktok'), ['1:1'])).toEqual({ fits: [], better: ['9:16'] });
    expect(shapeAdvice(shareTarget('instagram'), ['1:1', '16:9'])).toEqual({ fits: ['1:1'], better: ['4:5', '9:16'] });
    expect(shapeAdvice(shareTarget('email'), ['4:3'])).toEqual({ fits: ['4:3'], better: [] });
  });
});

describe('ids and posters', () => {
  it('knows its own ids', () => {
    expect(isShareTargetId('x')).toBe(true);
    expect(isShareTargetId('myspace')).toBe(false);
    expect(isShareTargetId(3)).toBe(false);
  });

  it('no poster is registered; one that is connected is found', () => {
    expect(directPosterFor('x')).toBeNull();
    const poster: DirectPoster = { canPost: (id) => id === 'linkedin', post: () => Promise.resolve({ url: null }) };
    expect(directPosterFor('linkedin', [poster])).toBe(poster);
    expect(directPosterFor('x', [poster])).toBeNull();
  });
});

describe('steps for the device in use', () => {
  it('a phone gets the app’s steps, a computer the website’s', () => {
    for (const id of ['instagram', 'tiktok'] as const) {
      const phone = stepsFor(shareTarget(id), 'phone').join(' ');
      const computer = stepsFor(shareTarget(id), 'computer').join(' ');
      expect(phone).not.toMatch(/website|upload page|computer/);
      expect(computer).toMatch(/website|upload page/);
      expect(computer).not.toMatch(/tap \+/);
    }
  });

  it('the same steps on both where they do not differ', () => {
    expect(stepsFor(shareTarget('x'), 'phone')).toEqual(stepsFor(shareTarget('x'), 'computer'));
  });
});
