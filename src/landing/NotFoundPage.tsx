import { useEffect } from 'react';
import { useAccount, wasSignedIn } from '@/account/account';
import { BRAND } from '@/brand';
import { Footer, Header } from './Landing';
import { notFoundPlaces, type SitePlace } from './sitePlaces';
import './sitePages.css';

/**
 * "Page not found" (D-231): any address this app does not have, and the admin
 * console for anyone but an admin, which must look exactly the same.
 *
 * public/route-boot.js keeps the address as it was typed and opens the site's
 * code; this page never opens the studio, so a typing mistake never makes a
 * new design. It has the site's bar and footer, says plainly what happened,
 * and offers the places people most likely wanted (./sitePlaces.ts).
 */
export function NotFoundPage({ noIndex = true }: {
  /** Tells search engines not to list the address; off where the page already says so (the admin console). */
  readonly noIndex?: boolean;
} = {}): React.JSX.Element {
  useEffect(() => { document.title = `Page not found · ${BRAND.name}`; }, []);
  useEffect(() => {
    if (!noIndex) return undefined;
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex';
    document.head.appendChild(meta);
    return () => { meta.remove(); };
  }, [noIndex]);
  const signedIn = useLooksSignedIn();
  return (
    <div className="lp" data-not-found-page>
      <a href="#main" className="lp-skip">Skip to content</a>
      <Header page="notfound" />
      <main id="main" tabIndex={-1}>
        <section className="lp-wrap sp-hero" aria-labelledby="not-found-title" data-not-found>
          <h1 id="not-found-title" className="lp-display lp-display--sm">Page not found</h1>
          <p className="lp-lede">
            There is nothing at <strong className="sp-address">{location.pathname}</strong>. The address may be
            mistyped, or the page may have moved. Nothing has been changed or created.
          </p>
          <PlaceList places={notFoundPlaces(signedIn)} />
        </section>
      </main>
      <Footer page="notfound" />
    </div>
  );
}

/** Signed in, or a browser that was and is still asking: the signed-in places, so nothing changes once the answer comes. */
function useLooksSignedIn(): boolean {
  const state = useAccount();
  return state.status === 'signed-in' || (state.status === 'checking' && wasSignedIn());
}

/** The ways on, each a link with a line saying what is there. */
export function PlaceList({ places, label = 'Where to go next' }: {
  readonly places: readonly SitePlace[];
  readonly label?: string;
}): React.JSX.Element {
  return (
    <nav aria-label={label}>
      <ul className="sp-places">
        {places.map((place) => (
          <li key={place.id}>
            <a href={place.href} className="sp-place" data-not-found-place={place.id}>
              <span className="sp-place-label">{place.label}</span>
              <span className="sp-place-hint">{place.hint}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
