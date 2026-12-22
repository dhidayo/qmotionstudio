import { useEffect, useState } from 'react';
import { BRAND } from '@/brand';
import { COMPANY } from '@/legal/company';
import { ContactLine } from '@/legal/parts';
import { isApplePlatform } from '@/ui/shell/platform';
import { gestureGroups, shortcutGroups, type HelpGroup } from '@/ui/shell/shortcuts';
import { Footer, Header } from './Landing';
import './sitePages.css';

/**
 * Help (D-231), at `/help`, with the site's bar and footer: how to start,
 * where designs are kept, the studio's own shortcuts and gestures (the same
 * lists as its Shortcuts window, src/ui/shell/shortcuts.ts), and how to reach
 * us, in the legal pages' own words (src/legal/parts.tsx), so it never shows
 * a contact detail that does not exist yet.
 */

const SECTIONS = [
  { id: 'start', title: 'Getting started' },
  { id: 'kept', title: 'Where your designs are kept' },
  { id: 'keys', title: 'Keyboard shortcuts' },
  { id: 'touch', title: 'Touch gestures' },
  { id: 'contact', title: 'How to get in touch' },
] as const;

export function HelpPage(): React.JSX.Element {
  useEffect(() => { document.title = `Help · ${BRAND.name}`; }, []);
  // The keys as this device writes them: ⌘ on a Mac, iPhone or iPad, Ctrl elsewhere.
  const [apple] = useState(() => isApplePlatform());
  return (
    <div className="lp" data-help-page>
      <a href="#main" className="lp-skip">Skip to content</a>
      <Header page="help" />
      <main id="main" tabIndex={-1}>
        <section className="lp-wrap sp-hero" aria-labelledby="help-title">
          <p className="lp-eyebrow">Help</p>
          <h1 id="help-title" className="lp-display lp-display--sm">Help with {BRAND.name}</h1>
          <p className="lp-lede">How to make your first design, where your work is kept, and the shortcuts that save time.</p>
          <nav className="sp-toc" aria-label="On this page">
            <ul>
              {SECTIONS.map((s) => <li key={s.id}><a href={`#${s.id}`}>{s.title}</a></li>)}
            </ul>
          </nav>
        </section>
        <div className="lp-wrap sp-help">
          <section id="start" aria-labelledby="start-title">
            <h2 id="start-title">Getting started</h2>
            <ol>
              <li><strong>Open Studio.</strong> You do not need an account to make or export a design.</li>
              <li><strong>Pick a design.</strong> Start from one made for what you need to say, or start a new image or video from Home.</li>
              <li><strong>Add your photos.</strong> Drop them in. The design places, crops and moves them. Change any word, colour or photo.</li>
              <li><strong>Export.</strong> Save a picture for a post or a thumbnail, or a video for Reels, TikTok and Stories.</li>
            </ol>
          </section>

          <section id="kept" aria-labelledby="kept-title">
            <h2 id="kept-title">Where your designs are kept</h2>
            <p>
              Signed out, your designs, photos and sounds are kept in this browser, on this device. Nothing is uploaded.
              Clearing the browser&apos;s site data deletes them, so save a design file from the studio&apos;s menu to keep a
              copy anywhere.
            </p>
            <p>
              Signed in, your designs are also saved to your account, so they open on your other devices. <a href="/home">Home</a> lists
              your recent designs and says where each one is saved: on this device only, or in your account.
            </p>
            <p>Our <a href="/privacy">privacy policy</a> and <a href="/cookies">cookie and storage policy</a> say exactly what is kept, and where.</p>
          </section>

          <section id="keys" aria-labelledby="keys-title">
            <h2 id="keys-title">Keyboard shortcuts</h2>
            <p>In the studio, press <kbd>?</kbd> to see these at any time.</p>
            <Groups groups={shortcutGroups(apple, false)} />
          </section>

          <section id="touch" aria-labelledby="touch-title">
            <h2 id="touch-title">Touch gestures</h2>
            <p>On a phone or a tablet, the studio works by touch.</p>
            <Groups groups={gestureGroups(true)} />
          </section>

          <section id="contact" aria-labelledby="contact-title" data-help-contact>
            <h2 id="contact-title">How to get in touch</h2>
            <ContactLine company={COMPANY} subject="Help" />
            <p>
              If something on the site does not work with your device or assistive technology, our{' '}
              <a href="/accessibility">accessibility statement</a> says what we know about and what we are doing about it.
            </p>
          </section>
        </div>
      </main>
      <Footer page="help" />
    </div>
  );
}

function Groups({ groups }: { readonly groups: readonly HelpGroup[] }): React.JSX.Element {
  return (
    <>
      {groups.map((group) => (
        <div key={group.title}>
          <h3>{group.title}</h3>
          <dl className="sp-keys">
            {group.rows.map(([keys, what]) => (
              <div key={keys} style={{ display: 'contents' }}>
                <dt>{keys}</dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </>
  );
}
