import { describe, expect, it } from 'vitest';
import { COMMON_DOMAINS, editDistance, suggestEmail } from './emailTypos';

describe('editDistance', () => {
  it('counts insertions, deletions and changes', () => {
    expect(editDistance('gmai.com', 'gmail.com')).toBe(1);
    expect(editDistance('gmaill.com', 'gmail.com')).toBe(1);
    expect(editDistance('gmeil.com', 'gmail.com')).toBe(1);
    expect(editDistance('', 'abc')).toBe(3);
    expect(editDistance('abc', '')).toBe(3);
    expect(editDistance('same', 'same')).toBe(0);
  });

  it('counts two letters swapped as one edit', () => {
    expect(editDistance('gmial.com', 'gmail.com')).toBe(1);
    expect(editDistance('hotmial.com', 'hotmail.com')).toBe(1);
  });
});

describe('suggestEmail', () => {
  it('catches the owner\'s case: gmai.com', () => {
    expect(suggestEmail('name@gmai.com')).toBe('name@gmail.com');
  });

  it('corrects common slips with every listed provider', () => {
    expect(suggestEmail('name@gmial.com')).toBe('name@gmail.com');
    expect(suggestEmail('name@gmail.con')).toBe('name@gmail.com');
    expect(suggestEmail('name@gmail.co')).toBe('name@gmail.com');
    expect(suggestEmail('name@googlemail.co')).toBe('name@googlemail.com');
    expect(suggestEmail('name@yaho.com')).toBe('name@yahoo.com');
    expect(suggestEmail('name@yahoo.co.k')).toBe('name@yahoo.co.uk');
    expect(suggestEmail('name@hotmial.com')).toBe('name@hotmail.com');
    expect(suggestEmail('name@hotmail.co.ku')).toBe('name@hotmail.co.uk');
    expect(suggestEmail('name@outlok.com')).toBe('name@outlook.com');
    expect(suggestEmail('name@lve.com')).toBe('name@live.com');
    expect(suggestEmail('name@iclod.com')).toBe('name@icloud.com');
    expect(suggestEmail('name@aol.cm')).toBe('name@aol.com');
    expect(suggestEmail('name@protonmial.com')).toBe('name@protonmail.com');
    expect(suggestEmail('name@proton.m')).toBe('name@proton.me');
  });

  it('says nothing about an address that is right, or far from any common one', () => {
    for (const domain of COMMON_DOMAINS) expect(suggestEmail(`name@${domain}`)).toBeNull();
    expect(suggestEmail('user@example.test')).toBeNull();
    expect(suggestEmail('grace@company.co.uk')).toBeNull();
    expect(suggestEmail('name@mail.example.test')).toBeNull();
  });

  it('keeps the part before the @ exactly as typed, and ignores the domain\'s capitals', () => {
    expect(suggestEmail('Grace.Example+team@GMAI.COM')).toBe('Grace.Example+team@gmail.com');
    expect(suggestEmail('  name@gmai.com  ')).toBe('name@gmail.com');
  });

  it('leaves what is not an address alone', () => {
    expect(suggestEmail('')).toBeNull();
    expect(suggestEmail('name')).toBeNull();
    expect(suggestEmail('@gmai.com')).toBeNull();
    expect(suggestEmail('name@')).toBeNull();
  });

  it('allows only one edit on a short name, so a near-miss three letters long is not forced on anyone', () => {
    expect(suggestEmail('name@xyl.com')).toBeNull();
    expect(suggestEmail('name@aaol.cm')).toBeNull();
  });
});
