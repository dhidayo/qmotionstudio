import { Fragment } from 'react';
import { LEGAL_PAGES, type LegalPageId } from '@/legal/pages';

/**
 * Links to the legal pages from inside the studio (D-194).
 *
 * They open in a new tab, so a design being made is never left behind, and
 * say so to a screen reader. Plain data from `@/legal/pages`: the pages
 * themselves are not loaded until one is opened.
 */
export function LegalLinks({ only, className = 'underline' }: {
  readonly only?: readonly LegalPageId[];
  readonly className?: string;
}): React.JSX.Element {
  const pages = LEGAL_PAGES.filter((page) => only === undefined || only.includes(page.id));
  return (
    <>
      {pages.map((page, i) => (
        <Fragment key={page.id}>
          {i > 0 && ' · '}
          <a href={page.path} target="_blank" rel="noopener" className={className} data-legal-link={page.id}>
            {page.label}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </Fragment>
      ))}
    </>
  );
}

/** The legal pages as a list of rows, for the account menu's help (D-194). */
export function LegalRows({ phone }: { readonly phone: boolean }): React.JSX.Element {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-1 p-0" aria-label="Legal and accessibility">
      {LEGAL_PAGES.map((page) => (
        <li key={page.id}>
          <a
            href={page.path}
            target="_blank"
            rel="noopener"
            data-legal-link={page.id}
            className={`ui-menu-item inline-flex items-center px-2 text-ink-muted underline hover:bg-sunk ${phone ? 'min-h-11 text-[14px]' : 'min-h-7 text-[12px]'}`}
          >
            {page.label}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * The notice under every way of signing in (D-194, docs/legal/form-consents.md):
 * "By continuing you agree to the Terms and confirm you have read the Privacy
 * policy." A notice, not a checkbox: continuing is the agreement, and nothing
 * is ticked for anyone. Marketing is never part of it.
 */
export function SignInNotice({ className = '' }: { readonly className?: string }): React.JSX.Element {
  const link = (path: string, words: string): React.JSX.Element => (
    <a href={path} target="_blank" rel="noopener" className="underline">
      {words}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
  return (
    <p className={className} data-consent-notice>
      By continuing you agree to the {link('/terms', 'Terms')} and confirm you have read the {link('/privacy', 'Privacy policy')}.
    </p>
  );
}

/**
 * The link at the end of an AI note in the studio (D-245): to the privacy
 * section that says what the feature sends and to whom, in a new tab, as
 * every legal link in the studio opens.
 */
export function PrivacySectionLink({ section }: { readonly section: 'ai-features' | 'subtitles' }): React.JSX.Element {
  return (
    <a href={`/privacy#${section}`} target="_blank" rel="noopener" className="underline" data-privacy-link={section}>
      How we handle it
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
