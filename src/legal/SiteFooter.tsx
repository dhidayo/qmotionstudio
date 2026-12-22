import { Mark, ThemeButton } from '@/landing/chrome';
import { LEGAL_PAGES } from './pages';
import { BRAND } from '@/brand';
import { markHomeWanted } from '@/account/home';
import { useAccount } from '@/account/account';
import { brandLink } from '@/landing/brandLink';

/**
 * The footer of every page of the site (D-194, D-231).
 *
 * The legal links sit in the same place and the same order on every page,
 * so help and contact are always found where they were last time (WCAG
 * 3.2.6). The notice that the product is in development stays, and links to
 * the terms, which say what it means.
 */
export function SiteFooter({ links, home = false }: {
  /** The page's own links, such as the landing page's sections. */
  readonly links?: readonly { readonly href: string; readonly label: string }[];
  /** On the home page itself the name is not a link back to it. */
  readonly home?: boolean;
}): React.JSX.Element {
  // The same logo rule as the bar's (D-231): "<name>, Home" to Home signed in, the name alone to the landing page signed out.
  const { label, ...link } = brandLink(useAccount().status === 'signed-in');
  const brand = (
    <>
      <Mark size={24} />
      <span>{BRAND.name}</span>
    </>
  );
  return (
    <footer className="lp-footer" data-site-footer>
      <div className="lp-wrap lp-footer-row">
        {home
          ? <div className="lp-brand lp-brand--static">{brand}</div>
          : <a {...link} className="lp-brand lp-brand--static" aria-label={label}>{brand}</a>}
        {links !== undefined && links.length > 0 && (
          <nav aria-label="Footer">
            <ul className="lp-footer-links">
              {/* A section of the home page is the home page, signed in or not (D-204). */}
              {links.map((link) => <li key={link.href}><a href={link.href} onClick={link.href.startsWith('/#') ? markHomeWanted : undefined}>{link.label}</a></li>)}
            </ul>
          </nav>
        )}
        <ThemeButton />
      </div>
      <nav aria-label="Legal" className="lp-wrap" data-legal-links>
        <ul className="lp-footer-links lp-legal-links">
          {LEGAL_PAGES.map((page) => <li key={page.id}><a href={page.path}>{page.label}</a></li>)}
        </ul>
      </nav>
      <p className="lp-wrap lp-small" data-footer-notice>
        {BRAND.name} is in development. Features may change and work can be lost, so export anything you want to
        keep. You use it at your own risk, within the limits our <a href="/terms">Terms</a> set out.
      </p>
    </footer>
  );
}
