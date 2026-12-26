import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BRAND } from '@/brand';
import { COMPANY, COUNTRIES, PLACEHOLDER_MARK, type Company, type Detail } from './company';
import { LegalPage } from './LegalLayout';
import { LEGAL_DOCS } from './docs';
import { LEGAL_PAGES } from './pages';
import { LEGAL_PATHS } from '../../deploy/routes';
import { AI_CREDIT_COSTS, AI_MONTHLY_CREDITS } from '@/plans/aiAllowance';

/**
 * The legal pages never show a placeholder as if it were real (D-194).
 *
 * Every business detail the owner has not supplied yet is a fake value in
 * company.ts, marked `isPlaceholder`. Each page is rendered whole, header and
 * footer included, and must contain none of them; it says in plain words
 * that the detail will be listed soon instead.
 */

function details(company: Company): Detail[] {
  return [
    company.tradingName,
    ...COUNTRIES.map((c) => company.entities[c]),
    ...COUNTRIES.map((c) => company.addresses[c]),
    company.contactEmail,
    company.privacyOfficer,
    company.lastUpdated,
  ];
}

function render(id: keyof typeof LEGAL_DOCS, company: Company): string {
  return renderToStaticMarkup(createElement(LegalPage, { doc: LEGAL_DOCS[id](company), company }));
}

const REAL: Company = {
  tradingName: { value: BRAND.name, isPlaceholder: false },
  entities: {
    canada: { value: 'Maple Test Inc.', isPlaceholder: false },
    uk: { value: 'Thames Test Ltd', isPlaceholder: false },
    nigeria: { value: 'Lagoon Test Ltd', isPlaceholder: false },
  },
  addresses: {
    canada: { value: '10 Test Road, Ottawa', isPlaceholder: false },
    uk: { value: '20 Test Lane, Leeds', isPlaceholder: false },
    nigeria: { value: '30 Test Close, Abuja', isPlaceholder: false },
  },
  contactEmail: { value: 'hello@test.example', isPlaceholder: false },
  privacyOfficer: { value: 'Head of Privacy', isPlaceholder: false },
  lastUpdated: { value: '2026-12-09', isPlaceholder: false },
};

describe('the legal pages and the business details (D-194)', () => {
  it('has a page for every legal address the hosts serve', () => {
    expect(LEGAL_PAGES.map((p) => p.path)).toEqual([...LEGAL_PATHS]);
  });

  it('marks every placeholder clearly, so none can pass for real', () => {
    for (const item of details(COMPANY)) {
      if (item.isPlaceholder) expect(item.value).toContain(PLACEHOLDER_MARK);
    }
  });

  for (const page of LEGAL_PAGES) {
    it(`never shows a placeholder on ${page.path}`, () => {
      const html = render(page.id, COMPANY);
      expect(html).not.toContain(PLACEHOLDER_MARK);
      expect(html).not.toMatch(/example\.invalid/i);
      for (const item of details(COMPANY)) {
        if (item.isPlaceholder) expect(html, item.value).not.toContain(item.value);
      }
    });

    it(`shows the real details on ${page.path} once they are supplied`, () => {
      const html = render(page.id, REAL);
      expect(html).not.toContain('will be listed here soon');
      expect(html).not.toContain('will be named here soon');
    });

    it(`has one main heading, a summary and the review line on ${page.path}`, () => {
      const html = render(page.id, COMPANY);
      expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
      expect(html).toContain(`>${page.title}</h1>`);
      expect(html).toContain('In short');
      expect(html).toContain('A lawyer will review it');
      // British prose with no long dashes (the writing rules).
      expect(html).not.toMatch(/[–—]/);
    });
  }

  it('says where each detail will go while it is missing', () => {
    const html = render('privacy', COMPANY);
    expect(html).toContain('Our registered address in Canada will be listed here soon.');
    expect(html).toContain('Our registered address in the UK will be listed here soon.');
    expect(html).toContain('Our registered address in Nigeria will be listed here soon.');
    expect(html).toContain('Our contact email address will be listed here soon.');
  });

  it('links the real email address, and the companies, when they are known', () => {
    const html = render('privacy', REAL);
    expect(html).toContain('href="mailto:hello@test.example?subject=Privacy"');
    for (const country of COUNTRIES) {
      expect(html).toContain(REAL.entities[country].value);
      expect(html).toContain(REAL.addresses[country].value);
    }
    expect(render('accessibility', REAL)).toContain('mailto:hello@test.example');
    expect(render('refunds', REAL)).toContain('mailto:hello@test.example');
  });

  it('marks the paid-plan clauses as applying when paid plans are offered', () => {
    expect(render('terms', COMPANY)).toContain('When paid plans are offered.');
    expect(render('refunds', COMPANY)).toContain('This policy applies when paid plans are offered.');
  });

  it('says the Google picture is copied once, and keeps the promise of no images from other companies (D-212)', () => {
    const html = render('privacy', COMPANY);
    expect(html.replace(/\s+/g, ' ')).toContain('When you sign in with Google and have no picture, we copy your Google profile picture to our servers once to use as your picture; you can change or remove it on your profile page.');
    expect(html.replace(/\s+/g, ' ')).toContain('The site loads no fonts, scripts or images from other companies');
  });

  it('does not claim full compliance in the accessibility statement', () => {
    const html = render('accessibility', COMPANY);
    expect(html).toContain('partly conformant');
    expect(html).not.toMatch(/fully (compliant|conformant)/i);
  });

  it('keeps the limitation of liability fair under UK consumer law', () => {
    const html = render('terms', COMPANY);
    expect(html).toContain('death or personal injury');
    expect(html).toContain('fraud');
    expect(html).toContain('does not affect your legal rights');
  });

  it('publishes the approved AI wording in the privacy policy, with its providers (D-245)', () => {
    const html = render('privacy', COMPANY).replace(/\s+/g, ' ');
    expect(html).toContain('id="ai-features"');
    expect(html).toContain('id="subtitles"');
    expect(html).toContain('These features use an AI model made by Anthropic, PBC, a company in the United States.');
    expect(html).toContain('never send your photos, videos, logo, sound, your name, your email address or your account details');
    expect(html).toContain('Cloudflare runs the model in its own data centres, which may be outside Nigeria.');
    // Both providers are in the list of companies that help us.
    expect(html).toContain('<th scope="row">Anthropic</th>');
    expect(html).toContain('writes out subtitles when you ask for them (Workers AI)');
  });

  it('publishes the AI terms with the credits the code charges (D-245)', () => {
    const html = render('terms', COMPANY).replace(/\s+/g, ' ');
    expect(html).toContain('id="ai"');
    expect(html).toContain(`currently ${AI_MONTHLY_CREDITS.free} on Free and ${AI_MONTHLY_CREDITS.pro} on Pro; on Team, ${AI_MONTHLY_CREDITS.team} for each seat`);
    expect(html).toContain(`Describe your design uses ${AI_CREDIT_COSTS.design} credits, Change it by asking uses ${AI_CREDIT_COSTS.change}, Write a caption uses ${AI_CREDIT_COSTS.caption}, and Add subtitles uses ${AI_CREDIT_COSTS.subtitles} for each started minute`);
    expect(html).toContain('href="/privacy#ai-features"');
  });

  it('leaves no square-bracketed drafting note on any legal page (D-245)', () => {
    for (const id of Object.keys(LEGAL_DOCS) as (keyof typeof LEGAL_DOCS)[]) {
      const article = render(id, COMPANY).split('<article')[1] ?? '';
      expect(article, id).not.toMatch(/\[[A-Z][^\]]*\]/);
    }
  });
});
