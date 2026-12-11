import { describe, expect, it } from 'vitest';
import { templatesForMode } from './manifest';
import { matchesSearch, searchTerms } from './search';

const found = (mode: 'showcase' | 'motionAd', query: string): string[] =>
  templatesForMode(mode).filter((t) => matchesSearch(t, query)).map((t) => t.id);

describe('design search (D-200)', () => {
  // The occasions people type, in both the Image and the Video library.
  const occasions = [
    'birthday', 'wedding', 'anniversary', 'date', 'save the date', 'graduation', 'baby', 'christmas',
    'travel', 'party', 'sale', 'hiring', 'testimonial', 'menu', 'real estate', 'youtube', 'thank you',
  ];

  for (const mode of ['showcase', 'motionAd'] as const) {
    for (const query of occasions) {
      it(`finds designs for "${query}" in ${mode}`, () => {
        expect(found(mode, query).length).toBeGreaterThan(0);
      });
    }
  }

  it('still finds a design by its name, family and purpose', () => {
    expect(found('showcase', 'pull quote')).toContain('kinetic-quote');
    expect(found('showcase', 'kinetic type')).toContain('kinetic-statement');
    expect(found('showcase', 'before & after')).toContain('split-pair');
  });

  it('matches whole words from their start, so plurals and part-typed words work', () => {
    expect(found('showcase', 'weddings')).toEqual(found('showcase', 'wedding'));
    expect(found('showcase', 'wed').length).toBeGreaterThanOrEqual(found('showcase', 'wedding').length);
    expect(found('motionAd', 'birthday')).toContain('social-birthday');
  });

  it('does not find "date" inside other words', () => {
    // Before D-200 "date" was a plain substring and found every "update".
    const dates = found('motionAd', 'date');
    expect(dates).not.toContain('news-breaking');
  });

  it('needs every word to match, and ignores small words', () => {
    expect(searchTerms('The birthday of my friend')).toEqual(['birthday', 'friend']);
    expect(found('showcase', 'birthday zzzz')).toEqual([]);
    expect(found('showcase', 'the')).toHaveLength(templatesForMode('showcase').length);
  });

  it('keeps an occasion to the designs that suit it', () => {
    // A birthday search narrows the library rather than returning all of it.
    expect(found('showcase', 'birthday').length).toBeLessThan(templatesForMode('showcase').length * 0.75);
    expect(found('showcase', 'hiring')).not.toContain('ring-carousel');
    expect(found('showcase', 'birthday')).not.toContain('biz-webinar');
    expect(found('showcase', 'birthday')).toContain('el-date-card');
  });
});
