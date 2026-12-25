import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Landing } from './Landing';
import { setLeave } from './enter';
import { loadFonts } from '@/fonts/registry';

/**
 * The landing page (D-175): a chunk of its own, drawn without the editor.
 *
 * It does not wait for the fonts as the editor must (§3E): words in a
 * fallback face for a moment are fine on a page that is only read. It waits
 * a little, so a fast connection never shows the swap, and no longer.
 */
const FONT_WAIT_MS = 400;
/** The longest Home and the library wait for this device's designs before they first draw (D-236). */
const DEVICE_WAIT_MS = 600;

export function bootLanding(host: HTMLElement): void {
  // The start-up screen, kept to put back while the studio loads after Open Studio.
  const bootScreen = host.innerHTML;
  const root = createRoot(host);
  setLeave(() => {
    root.unmount();
    host.innerHTML = bootScreen;
  });

  // The same two faces the editor uses, already preloaded by the page.
  const ready = Promise.race([loadFonts(document.fonts), wait(FONT_WAIT_MS)]);
  // The site's other pages (D-188), each a chunk of its own: the landing page does not carry them.
  const page = sitePage(location.pathname);
  const content: Promise<React.JSX.Element> = page === 'pricing'
    ? import('./pricing/PricingPage').then(({ PricingPage }) => <PricingPage />)
    : page === 'order'
      ? import('./pricing/OrderPage').then(({ OrderPage }) => <OrderPage />)
      : page === 'team'
        // Team seats (D-190).
        ? import('./pricing/TeamPage').then(({ TeamPage }) => <TeamPage />)
      : page === 'admin'
        // The admin console (D-189): its own chunk, fetched only at /admin, never by an ordinary visit.
        ? import('@/admin/AdminConsole').then(({ AdminConsole }) => <AdminConsole />)
        : page === 'account'
          // The profile (D-204): the name and the picture.
          ? import('@/account/ProfilePage').then(({ ProfilePage }) => <ProfilePage />)
          : page === 'inbox'
            // Team messages (D-206).
            ? import('@/messages/InboxPage').then(({ InboxPage }) => <InboxPage />)
            : page === 'designs'
              // The library of designs (D-219): its own chunk, without the editor.
              ? import('@/library/LibraryPage').then(({ LibraryPage }) => <LibraryPage />)
            : page === 'portal'
              // Home (D-213): its own chunk, without the editor.
              ? import('@/home/HomePage').then(({ HomePage }) => <HomePage />)
              : page === 'help'
                // Help (D-231).
                ? import('./HelpPage').then(({ HelpPage }) => <HelpPage />)
                : page === 'notfound'
                  // An address this app does not have (D-231): never the studio.
                  ? import('./NotFoundPage').then(({ NotFoundPage }) => <NotFoundPage />)
                  : Promise.resolve(<Landing />);
  // Home and the library read this device's designs beside their code (D-236), so they first draw with them
  // and nothing jumps. A slow read is not waited for: the page then reads again itself, as before.
  const device = page === 'portal' || page === 'designs'
    ? Promise.race([import('@/home/deviceRead').then(({ readDeviceEarly }) => readDeviceEarly()).catch(() => undefined), wait(DEVICE_WAIT_MS)])
    : Promise.resolve();
  void Promise.all([ready.catch(() => undefined), content, device]).then(([, element]) => {
    root.render(<StrictMode>{element}</StrictMode>);
  }).catch(async (error: unknown) => {
    const { pageDidNotLoad } = await import('@/entry/failed');
    pageDidNotLoad(host, 'landing', error);
  });
}

/**
 * Which of the site's pages this address is (public/route-boot.js has already
 * chosen the landing code). The team console's sections are under `/team/`
 * (D-204), such as `/team/people`. `home` is the landing page; `portal` is
 * Home at `/home` (D-213). `help` is Help (D-231); any other address is
 * `notfound`, "Page not found" (D-231).
 */
export function sitePage(pathname: string): 'home' | 'portal' | 'designs' | 'pricing' | 'order' | 'team' | 'admin' | 'account' | 'inbox' | 'help' | 'notfound' {
  const path = pathname.replace(/\/+$/, '');
  if (path === '' || path === '/index.html') return 'home';
  if (path === '/home') return 'portal';
  if (path === '/pricing') return 'pricing';
  if (path === '/order') return 'order';
  if (path === '/team' || path.startsWith('/team/')) return 'team';
  if (path === '/admin') return 'admin';
  if (path === '/account') return 'account';
  if (path === '/inbox') return 'inbox';
  if (path === '/designs') return 'designs';
  if (path === '/help') return 'help';
  return 'notfound';
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}
