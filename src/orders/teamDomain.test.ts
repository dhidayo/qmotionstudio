import { describe, expect, it } from 'vitest';
import { BRAND } from '../brand';
import {
  PUBLIC_EMAIL_DOMAINS, emailDomain, isDomainName, isPublicEmailDomain, lockedMessage, onDomain, verificationRecordName, verificationRecordValue,
} from './teamDomain';

describe('company domains (D-201)', () => {
  it('refuses public email providers, the families\' country domains too', () => {
    for (const domain of ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'me.com', 'aol.com',
      'proton.me', 'protonmail.com', 'mail.com', 'zoho.com', 'yahoo.com', 'yahoo.co.uk', 'yahoo.com.ng', 'btinternet.com',
      'hotmail.fr', 'hotmail.co.uk', 'gmx.de', 'gmx.at', 'yandex.ru', 'yandex.kz', 'GMAIL.COM']) {
      expect(isPublicEmailDomain(domain), domain).toBe(true);
    }
    for (const domain of PUBLIC_EMAIL_DOMAINS) expect(isPublicEmailDomain(domain), domain).toBe(true);
  });

  it('lets a company\'s own domain through', () => {
    for (const domain of ['acme.example.test', 'example.test', 'acme.co.uk', 'studio.com.ng', 'yahoo-partners.example.test', 'gmailer.example.test']) {
      expect(isPublicEmailDomain(domain), domain).toBe(false);
    }
  });

  it('reads the domain of an address, and nothing that is not one', () => {
    expect(emailDomain('owner@Acme.Example.Test')).toBe('acme.example.test');
    expect(emailDomain('a@b@acme.example.test')).toBe('acme.example.test');
    expect(emailDomain('no-at-sign')).toBeNull();
    expect(emailDomain('@acme.example.test')).toBeNull();
    expect(emailDomain('x@localhost')).toBeNull();
    expect(emailDomain('x@-bad-.example.test')).toBeNull();
    expect(isDomainName('acme.example.test')).toBe(true);
    expect(isDomainName('acme')).toBe(false);
  });

  it('matches the domain exactly, not its subdomains', () => {
    expect(onDomain('ada@acme.example.test', 'acme.example.test')).toBe(true);
    expect(onDomain('ada@ACME.example.test', 'acme.example.test')).toBe(true);
    expect(onDomain('ada@eu.acme.example.test', 'acme.example.test')).toBe(false);
    expect(onDomain('ada@other.example.test', 'acme.example.test')).toBe(false);
  });

  it('names the TXT record from the brand module', () => {
    expect(verificationRecordName('acme.example.test')).toBe(`_${BRAND.fileStem}-verify.acme.example.test`);
    expect(verificationRecordValue('abc123')).toBe(`${BRAND.fileStem}-verify=abc123`);
    expect(lockedMessage('acme.example.test')).toBe('Your organisation, acme.example.test, manages your place on this team. Ask your team owner if you need to leave.');
  });
});
