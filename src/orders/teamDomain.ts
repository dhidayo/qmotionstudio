import { BRAND } from '../brand';

/**
 * A team's company domain (D-201), the rules the studio and the server share.
 *
 * A team owner who signed in with a company address (`name@acme.com`) can
 * claim that address's domain, prove it is theirs with a DNS TXT record, and
 * then keep members on that domain from leaving the team. Public email
 * providers can never be claimed: nobody owns gmail.com's people.
 */

/**
 * Public email providers, by exact domain. Families with many country
 * domains (yahoo.*, hotmail.*, gmx.*, yandex.*, live.*, outlook.*) are
 * matched by `PUBLIC_FAMILIES` as well, so yahoo.co.uk or hotmail.fr are
 * refused without being listed one by one.
 */
export const PUBLIC_EMAIL_DOMAINS: readonly string[] = [
  // Google, Microsoft, Apple, Yahoo, AOL
  'gmail.com', 'googlemail.com',
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'passport.com', 'windowslive.com',
  'icloud.com', 'me.com', 'mac.com',
  'yahoo.com', 'ymail.com', 'rocketmail.com', 'yahoo.co.uk', 'yahoo.co.in',
  'aol.com', 'aim.com', 'verizon.net',
  // Privacy-minded and European
  'proton.me', 'protonmail.com', 'protonmail.ch', 'pm.me', 'tutanota.com', 'tuta.io', 'tutamail.com',
  'gmx.com', 'gmx.net', 'gmx.de', 'web.de', 'mail.com', 'email.com', 'usa.com',
  'zoho.com', 'zohomail.com', 'fastmail.com', 'fastmail.fm', 'hey.com', 'mailfence.com', 'posteo.de',
  'yandex.com', 'yandex.ru', 'ya.ru', 'mail.ru', 'inbox.ru', 'list.ru', 'bk.ru', 'rambler.ru',
  'libero.it', 'virgilio.it', 'orange.fr', 'wanadoo.fr', 'free.fr', 'laposte.net', 'sfr.fr', 't-online.de',
  // United Kingdom
  'btinternet.com', 'btopenworld.com', 'talktalk.net', 'sky.com', 'virginmedia.com', 'blueyonder.co.uk',
  'ntlworld.com', 'tiscali.co.uk', 'aol.co.uk', 'live.co.uk', 'hotmail.co.uk', 'outlook.co.uk',
  // Nigeria and elsewhere in Africa
  'yahoo.com.ng', 'hotmail.com.ng', 'mweb.co.za', 'webmail.co.za', 'telkomsa.net',
  // Asia and the Americas
  'qq.com', '163.com', '126.com', 'sina.com', 'naver.com', 'daum.net', 'hanmail.net', 'rediffmail.com',
  'comcast.net', 'att.net', 'sbcglobal.net', 'cox.net', 'charter.net', 'earthlink.net', 'bellsouth.net',
  'uol.com.br', 'bol.com.br', 'terra.com.br',
  // Throwaway inboxes
  'mailinator.com', 'guerrillamail.com', 'temp-mail.org', '10minutemail.com', 'yopmail.com',
];

/** Providers with a domain in many countries: yahoo.co.uk, hotmail.fr, gmx.at, yandex.kz… */
export const PUBLIC_FAMILIES: readonly string[] = ['yahoo', 'hotmail', 'outlook', 'live', 'gmx', 'yandex', 'aol', 'zoho', 'icloud', 'protonmail'];

const PUBLIC = new Set(PUBLIC_EMAIL_DOMAINS);

/** Second-level labels that country domains put before the country: co.uk, com.ng, com.br. */
const COUNTRY_SECOND = new Set(['co', 'com', 'net', 'org', 'ne', 'or']);

/** Whether `domain` is a public email provider's: listed, or a family's country domain. */
export function isPublicEmailDomain(domain: string): boolean {
  const d = domain.trim().toLowerCase();
  if (PUBLIC.has(d)) return true;
  const labels = d.split('.');
  // family.tld, or family.co.uk / family.com.ng
  if (labels.length === 2) return PUBLIC_FAMILIES.includes(labels[0] ?? '');
  if (labels.length === 3 && COUNTRY_SECOND.has(labels[1] ?? '') && (labels[2] ?? '').length === 2) return PUBLIC_FAMILIES.includes(labels[0] ?? '');
  return false;
}

/** A host name of at least two labels, each a letter-or-digit name as DNS allows. */
export function isDomainName(domain: string): boolean {
  if (domain.length < 3 || domain.length > 253) return false;
  const labels = domain.split('.');
  return labels.length >= 2 && labels.every((label) => /^(?!-)[a-z0-9-]{1,63}(?<!-)$/.test(label)) && /[a-z]/.test(labels[labels.length - 1] ?? '');
}

/** The domain of an email address, in lower case: `name@Acme.com` → `acme.com`; null if there is none to read. */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at <= 0) return null;
  const domain = email.slice(at + 1).trim().toLowerCase().replace(/\.$/, '');
  return isDomainName(domain) ? domain : null;
}

/** Whether `email` is an address on exactly `domain` (not a subdomain of it). */
export function onDomain(email: string, domain: string): boolean {
  return emailDomain(email) === domain.toLowerCase();
}

/** The DNS record that proves the domain: a TXT record at this name… */
export function verificationRecordName(domain: string): string {
  return `_${BRAND.fileStem}-verify.${domain}`;
}

/** …holding this text. */
export function verificationRecordValue(token: string): string {
  return `${BRAND.fileStem}-verify=${token}`;
}

/** The line a locked member reads in place of Leave, and the server's reason for refusing. */
export function lockedMessage(domain: string): string {
  return `Your organisation, ${domain}, manages your place on this team. Ask your team owner if you need to leave.`;
}
