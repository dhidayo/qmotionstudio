import type { ReactNode } from 'react';
import { COUNTRIES, COUNTRY_NAMES, detail, hasContactEmail, type Company } from './company';

/**
 * Small pieces the legal pages share (D-194). Each detail from company.ts
 * goes through `detail()`, so a placeholder is never shown: the page says in
 * plain words that the real detail will be listed soon.
 */

export const PENDING_EMAIL = 'Our contact email address will be listed here soon.';

/** The email address as a link, or a plain sentence while it is not yet known. */
export function ContactEmail({ company, subject }: { company: Company; subject?: string | undefined }): React.JSX.Element {
  if (!hasContactEmail(company)) return <span data-pending>{PENDING_EMAIL}</span>;
  const address = company.contactEmail.value;
  const href = `mailto:${address}${subject === undefined ? '' : `?subject=${encodeURIComponent(subject)}`}`;
  return <a href={href}>{address}</a>;
}

/** How to reach us, in one sentence and a link. */
export function ContactLine({ company, subject, lead = 'Email us at' }: { company: Company; subject?: string | undefined; lead?: string }): React.JSX.Element {
  if (!hasContactEmail(company)) {
    return <p>{PENDING_EMAIL} Until then we cannot take messages through this page, and we are sorry for that.</p>;
  }
  return <p>{lead} <ContactEmail company={company} subject={subject} />.</p>;
}

/** Who we are in each country: the company and its registered address. */
export function Entities({ company }: { company: Company }): React.JSX.Element {
  return (
    <ul className="lg-entities">
      {COUNTRIES.map((country) => {
        const name = COUNTRY_NAMES[country];
        const place = country === 'uk' ? 'the UK' : name;
        return (
          <li key={country}>
            <strong>{country === 'uk' ? 'United Kingdom' : name}:</strong>{' '}
            {detail(company.entities[country], `Our registered company in ${place} will be named here soon.`)}{' '}
            {detail(company.addresses[country], `Our registered address in ${place} will be listed here soon.`)}
          </li>
        );
      })}
    </ul>
  );
}

/** Quebec's person in charge of protecting personal information (Law 25). */
export function PrivacyOfficer({ company }: { company: Company }): React.JSX.Element {
  return (
    <>{detail(company.privacyOfficer, 'The person in charge of protecting personal information will be named here soon.')}</>
  );
}

/**
 * A table that keeps its columns on a phone and scrolls sideways inside its
 * own box, so the page itself never does (WCAG 1.4.10 allows this for data
 * tables). The box takes focus so a keyboard can scroll it too.
 */
export function Table({ caption, head, rows }: {
  caption: string;
  head: readonly string[];
  rows: readonly (readonly ReactNode[])[];
}): React.JSX.Element {
  return (
    <div className="lg-table" role="region" aria-label={caption} tabIndex={0}>
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>{head.map((cell) => <th key={cell} scope="col">{cell}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (j === 0 ? <th key={j} scope="row">{cell}</th> : <td key={j}>{cell}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A note that a part applies only once paid plans or accounts are offered. */
export function WhenOffered({ children }: { children: ReactNode }): React.JSX.Element {
  return <p className="lg-when"><strong>When paid plans are offered.</strong> {children}</p>;
}
