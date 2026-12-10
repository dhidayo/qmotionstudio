import { formatDate, type Company } from '../company';
import type { LegalDoc } from '../LegalLayout';
import { LEGAL_PAGES } from '../pages';
import { ContactLine } from '../parts';
import { BRAND } from '@/brand';

/**
 * The accessibility statement (D-194). It names the standard we aim for,
 * says how we test, lists what does not work yet in plain words, and says
 * how to report a barrier and how soon we reply. It does not claim full
 * compliance: some checks do not pass yet, and those are listed.
 */

/** When the last full check was made. Change it with each audit. */
export const LAST_AUDIT = '2026-12-09';

/** How many working days we take to reply to a reported barrier. */
export const REPLY_WORKING_DAYS = 5;

export function accessibilityDoc(company: Company): LegalDoc {
  const info = LEGAL_PAGES.find((page) => page.id === 'accessibility');
  if (!info) throw new Error('The accessibility page is missing from LEGAL_PAGES.');
  return {
    info,
    summary: [
      `We want everyone to be able to use ${BRAND.name}, including people who use a keyboard, a screen reader, zoom or other assistive technology.`,
      'We aim to meet the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA. We meet most of it, but not all yet, so the site is partly conformant.',
      'Below we list what does not work well yet, and what you can do instead.',
      `If something stops you, tell us. We reply within ${String(REPLY_WORKING_DAYS)} working days.`,
    ],
    sections: [
      {
        id: 'standard',
        title: 'The standard we aim for',
        body: (
          <>
            <p>
              The Web Content Accessibility Guidelines (WCAG) are the international standard for accessible websites.
              We aim for version 2.2 at level AA, which is also the level that laws such as the UK Equality Act 2010,
              the Accessible Canada Act and the European Accessibility Act look to.
            </p>
            <p>
              <strong>Status:</strong> partly conformant. Most of the site meets the standard, and the parts that do not
              are listed below. We do not use an &ldquo;accessibility overlay&rdquo; (an add-on widget that claims to fix
              a site automatically). We fix the site itself.
            </p>
          </>
        ),
      },
      {
        id: 'works',
        title: 'What you can do',
        body: (
          <ul>
            <li>Use every control with a keyboard alone, with a visible focus ring, and a &ldquo;Skip to content&rdquo; link on each page.</li>
            <li>Use a screen reader: buttons, fields and windows have names, notices are read out, and every page has one main heading.</li>
            <li>Zoom the page to 200% or use a screen as narrow as 320 pixels without scrolling sideways on the home page and these pages.</li>
            <li>Change text spacing, and use light or dark mode, with text that keeps clear contrast.</li>
            <li>Ask your device to reduce motion: the studio&apos;s own panels stop moving, and design previews show a still picture.</li>
            <li>Pause the moving designs on the home page with the Pause button, and pause design previews in the studio from the design library or your account menu.</li>
            <li>Paste a sign-in code, when accounts open, rather than type it.</li>
          </ul>
        ),
      },
      {
        id: 'limits',
        title: 'What does not work well yet',
        body: (
          <>
            <ul>
              <li>
                <strong>The picture itself is visual.</strong> The design you are making is drawn as a picture, which a
                screen reader cannot describe. To help, the Elements list names every part of the design (each photo,
                word, shape and sticker), and every word in a design can be read and changed in an ordinary text field.
                The pictures and videos you export do not carry a description. Please add your own alt text or captions
                when you post them.
              </li>
              <li>
                <strong>Some timeline actions need dragging.</strong> Moving a scene, a photo, a layer or a music clip
                has buttons or sliders as well as dragging. Moving an effect or a photo&apos;s motion along the timeline
                can be done with the keyboard but still needs a drag with a mouse or finger. We plan to add buttons.
              </li>
              <li>
                <strong>Pinch zoom on the picture.</strong> In the studio on a phone or tablet, a pinch that starts on
                the picture you are making zooms the picture, so you can work on small details. A pinch anywhere else,
                such as on the tools, zooms the page as normal, and so does a pinch on the home page and these pages.
                Your device&apos;s own text size and zoom settings also work.
              </li>
              <li>
                <strong>The studio on a narrow screen.</strong> The studio is an editor with a picture, a timeline and
                tools. At 320 pixels wide some rows of tools scroll sideways within themselves, by design.
              </li>
              <li>
                <strong>Effects that flash.</strong> The Flash, Lightning and Flicker effects are limited so they never
                flash more than three times a second, whatever their settings. The glitch effects and the Flash Cut and
                Glitch Cut designs still change parts of the picture quickly for a moment. People sensitive to flashing
                may want to avoid them; each is named clearly in the studio.
              </li>
              <li>
                <strong>Screen reader testing.</strong> We have checked names, roles and headings with the browser&apos;s
                accessibility tree, which is what screen readers read, but we have not yet completed a full test with a
                screen reader such as NVDA, JAWS or VoiceOver. It is planned.
              </li>
            </ul>
          </>
        ),
      },
      {
        id: 'testing',
        title: 'How we test',
        body: (
          <ul>
            <li><strong>Automated checks:</strong> axe, a widely used accessibility checker, runs against the WCAG 2.2 A and AA rules on the home page, these pages, the studio on a computer and on a phone, and its windows and sheets, in light and dark mode, each time the code changes.</li>
            <li><strong>Our own checks:</strong> colour contrast of all text, the size of every button on a phone (at least 24 by 24 pixels, and 44 for main controls), names on every control, the order of headings, and that nothing keeps moving when you ask for less motion.</li>
            <li><strong>Keyboard:</strong> we press Tab through each page and window to check that focus is always visible, never hidden behind a bar, and never trapped.</li>
            <li><strong>Zoom and reflow:</strong> we check pages at 320 pixels wide, at 200% text size and with wider text spacing.</li>
            <li><strong>Screen reader:</strong> we check what the browser&apos;s accessibility tree exposes. Full testing with a screen reader is still to come.</li>
          </ul>
        ),
      },
      {
        id: 'report',
        title: 'Report a barrier',
        body: (
          <>
            <p>
              If you cannot use part of {BRAND.name}, or this statement is wrong, please tell us. Say which page or
              tool it was, what you were trying to do, and which device, browser and assistive technology you use, if
              you are happy to.
            </p>
            <ContactLine company={company} subject="Accessibility barrier" />
            <p>
              We will reply within {REPLY_WORKING_DAYS} working days, and tell you what we will do and when. If you need
              information from this site in another format, ask and we will do our best to provide it.
            </p>
            <p>
              If you are not happy with our reply, you can contact the Equality Advisory and Support Service (EASS) in
              Great Britain, the Equality Commission for Northern Ireland, or the human rights commission where you live.
            </p>
          </>
        ),
      },
      {
        id: 'date',
        title: 'About this statement',
        body: (
          <p>
            This statement was prepared on {formatDate(LAST_AUDIT)}, after our last full check of the site on that date.
            We will review it at least once a year, and whenever we make a large change.
          </p>
        ),
      },
    ],
  };
}
