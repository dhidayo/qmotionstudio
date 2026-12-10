import type { Company } from './company';
import type { LegalDoc } from './LegalLayout';
import type { LegalPageId } from './pages';
import { accessibilityDoc } from './content/accessibility';
import { cookiesDoc } from './content/cookies';
import { privacyDoc } from './content/privacy';
import { refundsDoc } from './content/refunds';
import { termsDoc } from './content/terms';

/** Each legal page's words, from the business details (D-194). */
export const LEGAL_DOCS: Readonly<Record<LegalPageId, (company: Company) => LegalDoc>> = {
  privacy: privacyDoc,
  terms: termsDoc,
  cookies: cookiesDoc,
  refunds: refundsDoc,
  accessibility: accessibilityDoc,
};

export function legalDocFor(id: LegalPageId, company: Company): LegalDoc {
  return LEGAL_DOCS[id](company);
}
