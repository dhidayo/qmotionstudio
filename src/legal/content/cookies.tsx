import type { Company } from '../company';
import type { LegalDoc } from '../LegalLayout';
import { LEGAL_PAGES } from '../pages';
import { ContactLine, Table } from '../parts';

/**
 * The cookie and storage policy (D-194), from an audit of what the live site
 * actually stores (DECISIONS.md D-194). Everything is strictly necessary or a
 * setting the person chose, kept on their device and never sent to us, so
 * there is no consent banner; the page says why.
 *
 * If anything is added to the list below, DECISIONS.md D-194's audit and
 * this table change with it; `storageAudit.test.ts` fails on a new key.
 */

/** Every key the live site keeps in localStorage or sessionStorage, for the table and its test. */
export const STORED_KEYS: readonly { readonly key: string; readonly where: 'local' | 'session'; readonly purpose: string; readonly lasts: string }[] = [
  { key: 'ms.session', where: 'local', purpose: 'Remembers that you chose to sign in on this device, so the home page opens the studio. Holds no name or email.', lasts: 'Until you sign out' },
  { key: 'ms.tab', where: 'session', purpose: 'Remembers that the studio is already open in this tab, so a reload does not ask "Welcome back" again.', lasts: 'Until you close the tab' },
  { key: 'ms.theme', where: 'local', purpose: 'Your choice of light, dark or system theme.', lasts: 'Until you change it or clear site data' },
  { key: 'ms.tier', where: 'local', purpose: 'The Free or Pro test switch, while the test release lasts.', lasts: 'Until you change it or clear site data' },
  { key: 'ms.workspace', where: 'local', purpose: 'What you said you make most, so the studio opens on fitting designs.', lasts: 'Until you change it or clear site data' },
  { key: 'ms.favourites', where: 'local', purpose: 'The designs you starred.', lasts: 'Until you change it or clear site data' },
  { key: 'ms.brand', where: 'local', purpose: 'Your saved brand colours, fonts and logo settings.', lasts: 'Until you change it or clear site data' },
  { key: 'ms.previews', where: 'local', purpose: 'Whether you paused the moving previews of designs.', lasts: 'Until you change it or clear site data' },
  { key: 'ms.quickstart', where: 'local', purpose: 'Whether you have seen or closed the quick start guide.', lasts: 'Until you clear site data' },
  { key: 'ms.videoSceneTip, ms.phoneTimelineTip', where: 'local', purpose: 'Whether you have seen a one-time tip, so it is not shown again.', lasts: 'Until you clear site data' },
  { key: 'ms.keyboard', where: 'local', purpose: 'Whether a keyboard has been used, so the studio shows keyboard shortcuts rather than touch gestures.', lasts: 'Until you clear site data' },
  { key: 'ms.pane.library, ms.pane.inspector, ms.timelineHeight, ms.timeline', where: 'local', purpose: 'The sizes of the panels and the timeline, if you changed them.', lasts: 'Until you change them or clear site data' },
  { key: 'ms.sections.closed, ms.sections.opened, ms.library.folded', where: 'local', purpose: 'Which settings sections and design groups you folded away.', lasts: 'Until you change them or clear site data' },
];

export function cookiesDoc(company: Company): LegalDoc {
  const info = LEGAL_PAGES.find((page) => page.id === 'cookies');
  if (!info) throw new Error('The cookies page is missing from LEGAL_PAGES.');
  return {
    info,
    summary: [
      'The site sets no cookies today.',
      'It keeps your projects, photos and settings in your browser’s storage on your device, so the studio works. None of it is sent to us.',
      'There is no analytics, advertising or tracking, and nothing is loaded from other companies.',
      'Because everything we store is needed for the service you asked for, or is a setting you chose, we do not need to ask for consent, so there is no cookie banner.',
    ],
    sections: [
      {
        id: 'what',
        title: 'Cookies and device storage',
        body: (
          <>
            <p>
              A cookie is a small file a website keeps in your browser. Websites can also keep information in other
              parts of the browser, such as &ldquo;local storage&rdquo; and a database called IndexedDB. The UK&apos;s
              Privacy and Electronic Communications Regulations (PECR), and similar laws in the EU, cover all of these,
              not just cookies.
            </p>
            <p>
              The law says a site must ask for your consent before it stores anything on your device, unless the storage
              is strictly necessary to give you a service you asked for. Storage that remembers a setting you chose, such
              as dark mode, is treated the same way.
            </p>
          </>
        ),
      },
      {
        id: 'cookies',
        title: 'Cookies',
        body: (
          <>
            <p>The site sets no cookies today.</p>
            <p>
              <strong>When accounts open,</strong> signing in will set a cookie that keeps you signed in for up to 30
              days, and a security check from Cloudflare (called Turnstile) may run when you ask for a sign-in code, to
              stop automated abuse. Both are strictly necessary for signing in, so they will not need consent either. We
              will update this page before they are used.
            </p>
          </>
        ),
      },
      {
        id: 'storage',
        title: 'What we keep in your browser',
        body: (
          <>
            <Table
              caption="Your work, kept in the browser's database (IndexedDB)"
              head={['Name', 'What it holds', 'How long']}
              rows={[
                ['motion-studio-projects', 'Your projects: the designs, words and settings.', 'Until you delete the project or clear site data'],
                ['motion-studio-media', 'The photos, videos and sounds you added.', 'Until you remove them or clear site data'],
                ['motion-studio-fonts', 'Fonts you uploaded.', 'Until you remove them or clear site data'],
                ['motion-studio-meta', 'Which project you had open last, so it reopens.', 'Until you clear site data'],
              ]}
            />
            <Table
              caption="Settings, kept in local storage and session storage"
              head={['Name', 'What it is for', 'How long']}
              rows={STORED_KEYS.map((item) => [
                <code key="k">{item.key}</code>,
                item.purpose,
                item.where === 'session' ? `${item.lasts} (session storage)` : item.lasts,
              ])}
            />
            <Table
              caption="Offline copies, kept by the browser's service worker"
              head={['Name', 'What it is for', 'How long']}
              rows={[
                ['Service worker', 'A small program the browser runs for this site, so the studio opens and works offline once it has loaded.', 'Until you remove the site or clear site data'],
                ['Cache Storage: the app files', 'A copy of the site’s own code, styles, fonts and icons, for offline use.', 'Replaced when a new version arrives'],
                ['Cache Storage: pictures', 'Copies of design previews and sample photos you have already seen.', 'Up to 600 pictures, oldest removed first'],
                ['Cache Storage: sounds', 'Copies of library sounds you have listened to or used.', 'Up to 40 sounds, oldest removed first'],
              ]}
            />
            <p>
              The studio also asks your browser to keep its storage &ldquo;persistent&rdquo;, so your projects are not
              cleared to free up space. Your browser may ask you about this.
            </p>
          </>
        ),
      },
      {
        id: 'third',
        title: 'Other companies',
        body: (
          <p>
            None. The site loads no fonts, scripts, images or videos from other companies, and has no analytics,
            advertising or social media plugins. Its security settings stop the page from contacting any other website.
            Our hosting provider delivers the pages and sees the technical details any website sees, as our{' '}
            <a href="/privacy">privacy policy</a> explains.
          </p>
        ),
      },
      {
        id: 'banner',
        title: 'Why there is no cookie banner',
        body: (
          <>
            <p>
              Everything in the tables above either makes the service you asked for work (your projects, your photos,
              offline use) or remembers a choice you made on this device (your theme, your favourites, a tip you closed).
              All of it stays on your device and none of it is sent to us or anyone else. Under PECR that storage is
              exempt from consent, so a banner would only get in your way.
            </p>
            <p>
              If we ever add something that is not strictly necessary, such as analytics, we will ask first, with
              &ldquo;Reject&rdquo; as easy to choose as &ldquo;Accept&rdquo;, and you will be able to change your mind
              from the footer of every page.
            </p>
          </>
        ),
      },
      {
        id: 'control',
        title: 'How to remove it',
        body: (
          <>
            <p>
              You can delete everything the site keeps by clearing the site&apos;s data in your browser&apos;s settings.
              This also deletes your projects, photos and settings, and we cannot get them back, so export anything you
              want to keep first.
            </p>
            <ContactLine company={company} subject="Cookies and storage" lead="If you have a question, email us at" />
          </>
        ),
      },
    ],
  };
}
