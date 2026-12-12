import type { ReactNode } from 'react';
import { Mark, ThemeButton } from '@/landing/chrome';
import { SiteAccountMenu } from '@/account/AccountMenu';
import { homeLinkProps } from '@/account/home';
import { COMPANY, formatDate, type Company } from './company';
import { LEGAL_PAGES, type LegalPageInfo } from './pages';
import { SiteFooter } from './SiteFooter';
import { BRAND } from '@/brand';

/**
 * One legal page (D-194): the same frame for the privacy policy, the terms,
 * the cookie policy, the refund policy and the accessibility statement.
 *
 * Each opens with a short summary in plain English, the date it last
 * changed, and one honest line saying it is general information that a
 * lawyer will review. Then a list of its sections, and the sections.
 */

export type LegalSection = {
  readonly id: string;
  readonly title: string;
  readonly body: ReactNode;
};

export type LegalDoc = {
  readonly info: LegalPageInfo;
  /** The page in a few lines, for someone who reads nothing else. */
  readonly summary: readonly ReactNode[];
  readonly sections: readonly LegalSection[];
};

/** The page's words alone: what the test renders, and what the page wraps. */
export function LegalArticle({ doc, company = COMPANY }: { doc: LegalDoc; company?: Company }): React.JSX.Element {
  return (
    <article className="lg-article" data-legal-page={doc.info.id}>
      <h1 className="lg-title">{doc.info.title}</h1>
      <p className="lg-updated">Last updated {formatDate(company.lastUpdated.value)}</p>
      <section className="lg-summary" aria-labelledby="summary-title">
        <h2 id="summary-title">In short</h2>
        <ul>
          {doc.summary.map((line, i) => <li key={i}>{line}</li>)}
        </ul>
      </section>
      <p className="lg-review" data-legal-review>
        This page is general information about how we work. A lawyer will review it, and we will update it if
        anything needs to change.
      </p>
      <nav className="lg-toc" aria-labelledby="toc-title">
        <h2 id="toc-title">On this page</h2>
        <ol>
          {doc.sections.map((section) => <li key={section.id}><a href={`#${section.id}`}>{section.title}</a></li>)}
        </ol>
      </nav>
      {doc.sections.map((section) => (
        <section key={section.id} id={section.id} className="lg-section" aria-labelledby={`${section.id}-title`}>
          <h2 id={`${section.id}-title`}>{section.title}</h2>
          {section.body}
        </section>
      ))}
    </article>
  );
}

/** The whole page: the way past the header, the header, the words and the shared footer. */
export function LegalPage({ doc, company = COMPANY }: { doc: LegalDoc; company?: Company }): React.JSX.Element {
  return (
    <div className="lp lg">
      <a href="#main" className="lp-skip">Skip to content</a>
      <header className="lp-header">
        <nav className="lp-nav glass" aria-label="Main">
          <a {...homeLinkProps()} className="lp-brand" aria-label={`${BRAND.name}, home`} data-site-brand>
            <Mark />
            <span>{BRAND.name}</span>
          </a>
          <div className="lp-nav-end">
            <ThemeButton className="lp-hide-sm" />
            <a href="/studio" className="ui-btn lp-cta lp-cta--ink">Open Studio</a>
            {/* Signed in, the same account menu as every page (D-204), last in the bar (D-205); signed out, nothing to sign in to here. */}
            <SiteAccountMenu current="other" />
          </div>
        </nav>
      </header>
      <main id="main" tabIndex={-1} className="lp-wrap lg-main">
        <nav className="lg-pages" aria-label="Legal pages">
          <ul>
            {LEGAL_PAGES.map((page) => (
              <li key={page.id}>
                <a href={page.path} aria-current={page.id === doc.info.id ? 'page' : undefined}>{page.label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <LegalArticle doc={doc} company={company} />
      </main>
      <SiteFooter />
    </div>
  );
}
