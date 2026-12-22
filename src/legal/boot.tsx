import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { COMPANY } from './company';
import { LegalPage } from './LegalLayout';
import { legalDocFor } from './docs';
import { legalPageFor } from './pages';
import { setLeave } from '@/landing/enter';
import '@/landing/landing.css';
import './legal.css';
import { BRAND } from '@/brand';

/**
 * The legal pages (D-194): a chunk of their own, drawn without the editor or
 * the landing page's pictures. `public/route-boot.js` opens them at their
 * own addresses for everyone, signed in or not.
 */
export function bootLegal(host: HTMLElement): void {
  const info = legalPageFor(location.pathname) ?? legalPageFor('/privacy');
  if (!info) throw new Error('No legal page to show.');
  document.title = `${info.title} | ${BRAND.name}`;
  // The start-up screen, put back while the studio loads after Open Studio in the site's bar (D-231), as on the landing page.
  const bootScreen = host.innerHTML;
  const root = createRoot(host);
  setLeave(() => {
    root.unmount();
    host.innerHTML = bootScreen;
  });
  root.render(
    <StrictMode>
      <LegalPage doc={legalDocFor(info.id, COMPANY)} company={COMPANY} />
    </StrictMode>,
  );
  // A link to a section (/privacy#rights) lands on it once the page is drawn.
  if (location.hash.length > 1) {
    requestAnimationFrame(() => { document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView(); });
  }
}
