import type { Company } from '../company';
import type { LegalDoc } from '../LegalLayout';
import { LEGAL_PAGES } from '../pages';
import { ContactLine, Table } from '../parts';

/**
 * The cookie and storage policy (D-194), from an audit of what the site
 * actually stores (DECISIONS.md D-194), accounts included (D-187 to D-190).
 * Everything is strictly necessary for a service the person asked for, or a
 * setting they chose, so there is no consent banner; the page says why.
 *
 * If anything is added to the lists below, DECISIONS.md D-194's audit and
 * these tables change with it: `src/legal/storageAudit.test.ts` fails on a
 * new storage key or a new third-party origin, and `server/cookies.test.ts`
 * on a cookie the server sets that is not listed here.
 */

/**
 * Every entry is strictly necessary: storage that is not would need consent
 * first, and the tests refuse it. The type says so, so nothing else can be
 * added by accident.
 */
type Necessary = { readonly necessary: true };

/** Every key the site keeps in localStorage or sessionStorage, for the table and its test. */
export const STORED_KEYS: readonly (Necessary & { readonly key: string; readonly where: 'local' | 'session'; readonly purpose: string; readonly lasts: string })[] = [
  { necessary: true, key: 'ms.account', where: 'local', purpose: 'A mark that this browser was signed in when last checked, so the home page opens the studio straight away. Holds only the number 1, never your name or email.', lasts: 'Until you sign out' },
  { necessary: true, key: 'ms.orderDraft', where: 'session', purpose: 'The plan and details you typed on the order form, kept while you sign in with Google, which leaves the page. Never the consent boxes.', lasts: 'Until the order is sent or you close the tab' },
  { necessary: true, key: 'ms.currency, ms.billing', where: 'local', purpose: 'The currency and the monthly or yearly billing you chose on the pricing page.', lasts: 'Until you change them or clear site data' },
  { necessary: true, key: 'ms.trialNoticeDismissed', where: 'local', purpose: 'That you closed the notice about your trial ending, so it is not shown again for that trial.', lasts: 'Until you clear site data' },
  { necessary: true, key: 'adm.q', where: 'session', purpose: 'Administrators only: the last search in the admin console.', lasts: 'Until you close the tab' },
  { necessary: true, key: 'ms.home', where: 'session', purpose: 'Remembers that you followed a link to a section of the landing page while signed in, so the landing page opens instead of Home. Holds only the number 1.', lasts: 'Until you open Home or the studio, or close the tab' },
  { necessary: true, key: 'ms.homeNotice', where: 'local', purpose: 'That you put away a notice on Home, and until when: the one about keeping your designs safe stays away for seven days, the one about designs that would be removed after a plan ends for one day. Holds only times.', lasts: 'Until you clear site data' },
  { necessary: true, key: 'ms.homeShared', where: 'local', purpose: 'Whether Home shows the designs shared by everyone on your team or only by you. Holds only that choice.', lasts: 'Until you clear site data' },
  { necessary: true, key: 'ms.shellRail', where: 'local', purpose: 'Whether you collapsed the sidebar on Home, Designs and your other signed-in pages to a narrow rail. Holds only the number 1.', lasts: 'Until you change it or clear site data' },
  { necessary: true, key: 'ms.stars', where: 'local', purpose: 'The designs you starred while signed out, or before they reached your account, so they stay starred on this device. Holds only design ids and times; once a design is in your account its star is kept there instead.', lasts: 'Until you clear site data' },
  { necessary: true, key: 'ms.share', where: 'local', purpose: 'For each design you share from Export, the platform you last chose and the hashtags you typed, so Share to… opens as you left it. Kept for your 50 most recent designs; never sent anywhere.', lasts: 'Until you clear site data' },
  { necessary: true, key: 'ms.missingFileReloadAt', where: 'session', purpose: 'The time the page last reloaded itself to fetch a new version after an update, so it never reloads over and over. Holds only a time.', lasts: 'Until you close the tab' },
  { necessary: true, key: 'ms.securityReloadAt', where: 'session', purpose: "The time the page last reloaded itself to pass the site's security check again, so it never reloads over and over. Holds only a time.", lasts: 'Until you close the tab' },
  { necessary: true, key: 'ms.signInEmail', where: 'session', purpose: "The email address you typed in the sign-in window, kept while the page reloads to pass the site's security check, so you do not type it again. Filled in once, then removed.", lasts: 'Until the sign-in window next opens, ten minutes at most, or you close the tab' },
  { necessary: true, key: 'ms.tab', where: 'session', purpose: 'Remembers that the studio is already open in this tab, so a reload does not ask "Welcome back" again.', lasts: 'Until you close the tab' },
  { necessary: true, key: 'ms.theme', where: 'local', purpose: 'Your choice of light, dark or system theme.', lasts: 'Until you change it or clear site data' },
  { necessary: true, key: 'ms.tier', where: 'local', purpose: 'The Free or Pro test switch, while the test release lasts.', lasts: 'Until you change it or clear site data' },
  { necessary: true, key: 'ms.workspace', where: 'local', purpose: 'What you said you make most, so the studio opens on fitting designs.', lasts: 'Until you change it or clear site data' },
  { necessary: true, key: 'ms.favourites', where: 'local', purpose: 'The designs you starred.', lasts: 'Until you change it or clear site data' },
  { necessary: true, key: 'ms.brand', where: 'local', purpose: 'Your saved brand colours, fonts and logo settings.', lasts: 'Until you change it or clear site data' },
  { necessary: true, key: 'ms.previews', where: 'local', purpose: 'Whether you paused the moving previews of designs.', lasts: 'Until you change it or clear site data' },
  { necessary: true, key: 'ms.voiceHeadphones', where: 'local', purpose: 'That you said you wear headphones when recording a voice-over, so the design is heard while you record. Holds only the word on.', lasts: 'Until you change it or clear site data' },
  { necessary: true, key: 'ms.addToDesign', where: 'session', purpose: "When you use Add to a design in the Inbox: which file and which design, so the studio can add the file once the design opens. Holds the file's id, name and type, never the file itself.", lasts: 'Until the studio opens, ten minutes at most, or you close the tab' },
  { necessary: true, key: 'ms.quickstart', where: 'local', purpose: 'Whether you have seen or closed the quick start guide.', lasts: 'Until you clear site data' },
  { necessary: true, key: 'ms.videoSceneTip, ms.phoneTimelineTip', where: 'local', purpose: 'Whether you have seen a one-time tip, so it is not shown again.', lasts: 'Until you clear site data' },
  { necessary: true, key: 'ms.keyboard', where: 'local', purpose: 'Whether a keyboard has been used, so the studio shows keyboard shortcuts rather than touch gestures.', lasts: 'Until you clear site data' },
  { necessary: true, key: 'ms.pane.library, ms.pane.inspector, ms.timelineHeight, ms.timeline', where: 'local', purpose: 'The sizes of the panels and the timeline, if you changed them.', lasts: 'Until you change them or clear site data' },
  { necessary: true, key: 'ms.sections.closed, ms.sections.opened, ms.library.folded', where: 'local', purpose: 'Which settings sections and design groups you folded away.', lasts: 'Until you change them or clear site data' },
];

/** Every cookie the site sets, all of them for signing in. The server sets them, never the page's scripts. */
export const STORED_COOKIES: readonly (Necessary & { readonly name: string; readonly purpose: string; readonly lasts: string })[] = [
  { necessary: true, name: 'qms.session_token', purpose: 'Keeps you signed in to your account. It cannot be read by scripts on the page.', lasts: '30 days, renewed while you use the site, or until you sign out' },
  { necessary: true, name: 'qms.state', purpose: 'Only while you sign in with Google: checks that the person coming back from Google is the one who left.', lasts: 'A few minutes, and removed once you are back' },
  { necessary: true, name: 'qms.better-auth-passkey', purpose: 'Only while you use or add a passkey: holds the one-time challenge your passkey signs.', lasts: 'A few minutes' },
];

/** The other companies whose code runs on the site's pages, each for something strictly necessary. */
export const THIRD_PARTIES: readonly (Necessary & { readonly name: string; readonly origin: string; readonly purpose: string })[] = [
  {
    necessary: true,
    name: 'Cloudflare Turnstile',
    origin: 'https://challenges.cloudflare.com',
    purpose: 'A security check that runs, in its own frame, only when you ask for a sign-in code, to stop automated abuse. It is not used for advertising or to track you across websites.',
  },
];

export function cookiesDoc(company: Company): LegalDoc {
  const info = LEGAL_PAGES.find((page) => page.id === 'cookies');
  if (!info) throw new Error('The cookies page is missing from LEGAL_PAGES.');
  return {
    info,
    summary: [
      'The site sets cookies only to keep you signed in to an account. Without an account, it sets none.',
      'It keeps your projects, photos and settings in your browser’s storage on your device, so the studio works. Signed out, none of it is sent to us. Signed in, your projects and their media are also saved to your account, as our privacy policy explains.',
      'There is no analytics, advertising or tracking. The only code from another company is Cloudflare’s security check while you sign in.',
      'Because everything we store is strictly necessary for the service you asked for, or is a setting you chose, we do not need to ask for consent, so there is no cookie banner.',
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
            <p>
              The site sets cookies only when you sign in to an account. If you never sign in, it sets none. Each one
              is strictly necessary for signing in, so none of them needs consent. On a secure connection their names
              start with <code>__Secure-</code>.
            </p>
            <Table
              caption="Cookies, all strictly necessary, all for signing in"
              head={['Name', 'What it is for', 'How long']}
              rows={STORED_COOKIES.map((item) => [<code key="k">{item.name}</code>, item.purpose, item.lasts])}
            />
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
                ['motion-studio-notes', 'Private notes you add to a design. Only on this device: never sent to us or to your team, even when the design is shared.', 'Until you delete the note or the project, or clear site data'],
                ['motion-studio-meta', 'Which project you had open last, so it reopens.', 'Until you clear site data'],
                ['motion-studio-cloud', 'Only when you are signed in: which version of each project this device last saved to your account, and a fingerprint (SHA-256) of each file so it is uploaded once. Never your files themselves.', 'Until you delete your account or clear site data'],
              ]}
            />
            <Table
              caption="Settings and sign-in marks, kept in local storage and session storage, all strictly necessary"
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
          <>
            <p>
              The site loads no fonts, images or videos from other companies, and has no analytics, advertising or
              social media plugins. Its security settings stop the page from contacting any other website, with one
              exception, which is strictly necessary for signing in:
            </p>
            <ul>
              {THIRD_PARTIES.map((item) => <li key={item.name}><strong>{item.name}</strong>: {item.purpose}</li>)}
            </ul>
            <p>
              If you choose to sign in with Google, your browser visits Google&apos;s own page and comes back. Google&apos;s
              own cookie policy applies while you are there. Our hosting provider delivers the pages and sees the
              technical details any website sees, as our <a href="/privacy">privacy policy</a> explains.
            </p>
          </>
        ),
      },
      {
        id: 'banner',
        title: 'Why there is no cookie banner',
        body: (
          <>
            <p>
              Everything in the tables above either makes the service you asked for work (your projects, your photos,
              offline use, staying signed in) or remembers a choice you made on this device (your theme, your
              favourites, a tip you closed). The sign-in cookies go to our server, only to sign you in. When you are signed
              in, your projects and their media are saved to your account because that is what an account is for;
              everything else stays on your device and is never sent to us or anyone else. Under PECR all of it is exempt from consent,
              so a banner would only get in your way.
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
              Signing out removes the sign-in cookie. You can delete everything the site keeps by clearing the
              site&apos;s data in your browser&apos;s settings. This also deletes your projects, photos and settings on
              that device. Projects saved to your account stay there until you delete them or your account; anything
              not saved to an account cannot be got back, so export anything you want to keep first.
            </p>
            <ContactLine company={company} subject="Cookies and storage" lead="If you have a question, email us at" />
          </>
        ),
      },
    ],
  };
}
