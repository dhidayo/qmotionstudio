import { homeLinkProps } from '@/account/home';
import { BRAND } from '@/brand';

/**
 * Where the logo goes and what it is called (D-231): one rule for the site's
 * bar, its footer and the admin console. Signed in, it goes to Home and is
 * named "<name>, Home"; signed out, it goes to the landing page and is
 * named with the product name alone, the words it shows.
 */
export type BrandLink =
  | { readonly href: '/home'; readonly label: string }
  | (ReturnType<typeof homeLinkProps> & { readonly label: string });

export function brandLink(signedIn: boolean): BrandLink {
  return signedIn
    ? { href: '/home', label: `${BRAND.name}, Home` }
    : { ...homeLinkProps(), label: BRAND.name };
}
