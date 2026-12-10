/**
 * The legal pages (D-194), by address. Plain data with no React, so the
 * landing page's footer and the studio's menu can link to them without
 * loading the pages themselves.
 */

export type LegalPageId = 'privacy' | 'terms' | 'cookies' | 'refunds' | 'accessibility';

export type LegalPageInfo = {
  readonly id: LegalPageId;
  readonly path: `/${LegalPageId}`;
  /** The page's heading and, with the product's name, its title. */
  readonly title: string;
  /** The link's words in a footer or a menu. */
  readonly label: string;
};

export const LEGAL_PAGES: readonly LegalPageInfo[] = [
  { id: 'privacy', path: '/privacy', title: 'Privacy policy', label: 'Privacy' },
  { id: 'terms', path: '/terms', title: 'Terms and conditions', label: 'Terms' },
  { id: 'cookies', path: '/cookies', title: 'Cookie and storage policy', label: 'Cookies' },
  { id: 'refunds', path: '/refunds', title: 'Refund and cancellation policy', label: 'Refunds' },
  { id: 'accessibility', path: '/accessibility', title: 'Accessibility statement', label: 'Accessibility' },
];

export function legalPageFor(path: string): LegalPageInfo | undefined {
  const clean = path.replace(/\/+$/, '') || '/';
  return LEGAL_PAGES.find((page) => page.path === clean);
}
