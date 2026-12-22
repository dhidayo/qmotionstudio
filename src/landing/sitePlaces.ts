import { BRAND } from '@/brand';

/**
 * The ways on from "Page not found" (D-231), by who is looking. Pure, so the
 * rules are tested without a browser.
 *
 * Signed in, Home holds the person's designs, so it is offered once, as
 * Home. Signed out, the landing page says what the product is, and Designs
 * is Home's list of the designs kept in this browser (D-213 decision 3).
 */

export type SitePlace = {
  readonly id: 'landing' | 'home' | 'designs' | 'pricing' | 'help';
  readonly label: string;
  readonly hint: string;
  readonly href: string;
};

/** The one address of Help (D-231). */
export const HELP_PATH = '/help';

export function notFoundPlaces(signedIn: boolean): readonly SitePlace[] {
  const shared: readonly SitePlace[] = [
    { id: 'pricing', label: 'Pricing', hint: 'Every plan and what it costs', href: '/pricing' },
    { id: 'help', label: 'Help', hint: 'Getting started, shortcuts and how to reach us', href: HELP_PATH },
  ];
  if (signedIn) {
    return [
      { id: 'home', label: 'Home', hint: 'Your recent designs and what needs you', href: '/home' },
      { id: 'designs', label: 'Designs', hint: 'Every design you can open, with search and folders', href: '/designs' },
      ...shared,
    ];
  }
  return [
    { id: 'landing', label: BRAND.name, hint: `What ${BRAND.name} does and how it works`, href: '/' },
    { id: 'designs', label: 'Designs', hint: 'The designs kept in this browser', href: '/designs' },
    ...shared,
  ];
}
