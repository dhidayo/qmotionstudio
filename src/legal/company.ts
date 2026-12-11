import { BRAND } from '@/brand';

/**
 * The business details the legal pages quote, in one place (D-194).
 *
 * The owner supplies the real details later. Until then every value that is
 * not yet known is a clearly fake placeholder with `isPlaceholder: true`, and
 * the pages never show it: they say in plain words that the detail will be
 * listed soon (`detail()` below). A unit test renders every legal page and
 * fails if any placeholder value reaches it (legal.test.ts).
 *
 * To go live with a real detail, replace its `value` and set `isPlaceholder`
 * to false. Nothing else needs to change.
 */

export type Detail = {
  readonly value: string;
  readonly isPlaceholder: boolean;
};

export type Country = 'canada' | 'uk' | 'nigeria';

export type Company = {
  /** The name the product trades under. */
  readonly tradingName: Detail;
  /** The registered legal entity in each country. */
  readonly entities: Readonly<Record<Country, Detail>>;
  /** The registered address in each country. */
  readonly addresses: Readonly<Record<Country, Detail>>;
  /** Where people write about privacy, accessibility, refunds and anything legal. */
  readonly contactEmail: Detail;
  /** Quebec's Law 25: the person in charge of protecting personal information, by title. */
  readonly privacyOfficer: Detail;
  /** When the legal pages were last changed, as an ISO date (YYYY-MM-DD). */
  readonly lastUpdated: Detail;
};

export const COUNTRY_NAMES: Readonly<Record<Country, string>> = {
  canada: 'Canada',
  uk: 'the United Kingdom',
  nigeria: 'Nigeria',
};

export const COUNTRIES: readonly Country[] = ['canada', 'uk', 'nigeria'];

/** Every placeholder starts with this, so a test can find one anywhere it leaks. */
export const PLACEHOLDER_MARK = 'PLACEHOLDER';

export const COMPANY: Company = {
  tradingName: { value: BRAND.name, isPlaceholder: false },
  entities: {
    canada: { value: 'PLACEHOLDER Canada Entity Inc.', isPlaceholder: true },
    uk: { value: 'PLACEHOLDER UK Entity Ltd', isPlaceholder: true },
    nigeria: { value: 'PLACEHOLDER Nigeria Entity Ltd', isPlaceholder: true },
  },
  addresses: {
    canada: { value: 'PLACEHOLDER 1 Example Street, Toronto, Canada', isPlaceholder: true },
    uk: { value: 'PLACEHOLDER 1 Example Street, London, United Kingdom', isPlaceholder: true },
    nigeria: { value: 'PLACEHOLDER 1 Example Street, Lagos, Nigeria', isPlaceholder: true },
  },
  contactEmail: { value: 'PLACEHOLDER-legal@example.invalid', isPlaceholder: true },
  privacyOfficer: { value: 'PLACEHOLDER Person in charge of privacy', isPlaceholder: true },
  lastUpdated: { value: '2026-12-10', isPlaceholder: false },
};

/** The detail itself when it is real, otherwise the plain sentence given. Never a placeholder. */
export function detail(item: Detail, whilePending: string): string {
  return item.isPlaceholder ? whilePending : item.value;
}

/** Whether people can write to us yet. */
export function hasContactEmail(company: Company): boolean {
  return !company.contactEmail.isPlaceholder;
}

/** "9 December 2026", for the date at the top of each page. */
export function formatDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return iso;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
}
