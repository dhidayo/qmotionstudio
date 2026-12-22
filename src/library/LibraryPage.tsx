import { useEffect } from 'react';
import { BRAND } from '@/brand';
import { Footer, Header } from '@/landing/Landing';
import '@/landing/landing.css';
import '@/home/home.css';
import './library.css';
import { LibraryView } from './LibraryView';

/**
 * The library page, `/designs` (D-219), drawn by the site's code without the
 * editor: the site's bar and footer around the library's body
 * (./LibraryView.tsx), which a shared frame of signed-in pages can later
 * hold in their place.
 */
export function LibraryPage(): React.JSX.Element {
  useEffect(() => { document.title = `Designs · ${BRAND.name}`; }, []);
  return (
    <div className="lp hm" data-library-page>
      <a href="#main" className="lp-skip">Skip to content</a>
      <Header page="designs" />
      <main id="main" tabIndex={-1} className="lp-wrap lib-main">
        <LibraryView />
      </main>
      <Footer page="designs" />
    </div>
  );
}
