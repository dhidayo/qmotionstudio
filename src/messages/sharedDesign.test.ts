import { describe, expect, it } from 'vitest';
import { designLink } from '../cloud/teamDesigns';
import { sharedDesignOf, sharedDesignWords, splitSharedDesigns } from './sharedDesign';

const ORIGIN = 'https://app.example.test';

describe('sharedDesignOf (D-208)', () => {
  it('reads a design link on this site', () => {
    expect(sharedDesignOf(designLink(ORIGIN, 'm1', 'prj_menuboard'), ORIGIN)).toEqual({
      ownerId: 'm1', projectId: 'prj_menuboard', href: `${ORIGIN}/studio?design=m1.prj_menuboard`,
    });
    // A link to a comment on it is still the design.
    expect(sharedDesignOf(designLink(ORIGIN, 'm1', 'prj_menuboard', 'c1'), ORIGIN)?.projectId).toBe('prj_menuboard');
  });

  it('leaves other addresses alone', () => {
    expect(sharedDesignOf('https://elsewhere.example.test/studio?design=m1.prj_x', ORIGIN)).toBeNull();
    expect(sharedDesignOf(`${ORIGIN}/studio`, ORIGIN)).toBeNull();
    expect(sharedDesignOf(`${ORIGIN}/pricing?design=m1.prj_x`, ORIGIN)).toBeNull();
    expect(sharedDesignOf(`${ORIGIN}/studio?design=not a design`, ORIGIN)).toBeNull();
    expect(sharedDesignOf('not a link', ORIGIN)).toBeNull();
  });
});

describe('splitSharedDesigns', () => {
  it('takes design links out of the words, each design once', () => {
    const link = designLink(ORIGIN, 'm1', 'prj_menuboard');
    const { pieces, designs } = splitSharedDesigns(`Here it is: ${link} and again ${link}.`, ORIGIN);
    expect(designs.map((d) => d.projectId)).toEqual(['prj_menuboard']);
    expect(pieces.every((p) => p.kind === 'text')).toBe(true);
    expect(pieces.map((p) => p.text).join('')).toBe('Here it is:  and again .');
  });

  it('keeps other links as links', () => {
    const { pieces, designs } = splitSharedDesigns('See https://brand.example.test/colours', ORIGIN);
    expect(designs).toEqual([]);
    expect(pieces.at(-1)).toEqual({ kind: 'link', text: 'https://brand.example.test/colours', href: 'https://brand.example.test/colours' });
  });
});

describe('sharedDesignWords', () => {
  it('names a known design and who shared it', () => {
    expect(sharedDesignWords('Café menu board', 'Ada Example')).toEqual({ title: 'Café menu board', detail: 'Shared by Ada Example' });
    expect(sharedDesignWords('Spring sale', '')).toEqual({ title: 'Spring sale', detail: 'Shared with the team' });
  });

  it('says plainly when the design is not on the team\'s list', () => {
    expect(sharedDesignWords(null, null).title).toBe('A team design');
  });
});
