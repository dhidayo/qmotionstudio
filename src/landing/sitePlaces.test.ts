import { describe, expect, it } from 'vitest';
import { BRAND } from '@/brand';
import { brandLink } from './brandLink';
import { HELP_PATH, notFoundPlaces } from './sitePlaces';

describe('the ways on from "Page not found" (D-231)', () => {
  it('offers Home, Designs, Pricing and Help to someone signed in', () => {
    expect(notFoundPlaces(true).map((p) => [p.label, p.href])).toEqual([
      ['Home', '/home'],
      ['Designs', '/designs'],
      ['Pricing', '/pricing'],
      ['Help', HELP_PATH],
    ]);
  });

  it('offers the landing page, Designs, Pricing and Help to someone signed out', () => {
    expect(notFoundPlaces(false).map((p) => [p.label, p.href])).toEqual([
      [BRAND.name, '/'],
      ['Designs', '/designs'],
      ['Pricing', '/pricing'],
      ['Help', HELP_PATH],
    ]);
  });

  it('never offers the studio, which would make a new design', () => {
    for (const signedIn of [true, false]) {
      expect(notFoundPlaces(signedIn).some((p) => p.href.startsWith('/studio'))).toBe(false);
    }
  });
});

describe('the logo’s link and name (D-231)', () => {
  it(`goes to Home, named "${BRAND.name}, Home", signed in`, () => {
    expect(brandLink(true)).toEqual({ href: '/home', label: `${BRAND.name}, Home` });
  });

  it(`goes to the landing page, named "${BRAND.name}", signed out`, () => {
    const link = brandLink(false);
    expect(link.href).toBe('/');
    expect(link.label).toBe(BRAND.name);
  });
});
