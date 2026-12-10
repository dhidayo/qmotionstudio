import { currentRoute } from '@/entry/session';
import { startAccount } from '@/account/account';
import { pageDidNotLoad } from '@/entry/failed';
import { watchKeyboardInset } from '@/ui/shell/keyboardInset';
import './styles/index.css';

/**
 * The page's entry (D-175): the landing page at `/`, the studio at `/studio`.
 *
 * Which one was decided before this script ran (`public/route-boot.js`), so a
 * signed-in visit never draws the landing page first. Each is a chunk of its
 * own, so the landing page is drawn without downloading the editor, and the
 * editor opens without the landing page; this file is only the choice, and
 * the styles both share.
 */
const host = document.getElementById('root');
if (!host) throw new Error('Missing #root — index.html and main.tsx have diverged.');

// Who is signed in, asked of the server once as either page opens (D-187); neither waits for it.
startAccount();

// Windows and sheets stand above the on-screen keyboard while something is typed (D-193): the
// studio's, and the sign-in sheet on the landing, pricing and order pages (D-192). Once, for every page.
watchKeyboardInset();

if (currentRoute() === 'studio') {
  import('@/studio/boot')
    .then(({ bootStudio }) => { bootStudio(host); })
    .catch((error: unknown) => { pageDidNotLoad(host, 'studio', error); });
} else if (currentRoute() === 'legal') {
  // The privacy policy, terms and the other legal pages (D-194).
  import('@/legal/boot')
    .then(({ bootLegal }) => { bootLegal(host); })
    .catch((error: unknown) => { pageDidNotLoad(host, 'legal', error); });
} else {
  import('@/landing/boot')
    .then(({ bootLanding }) => { bootLanding(host); })
    .catch((error: unknown) => { pageDidNotLoad(host, 'landing', error); });
}
