import { describe, expect, it, vi } from 'vitest';
import { signInCodeEmail } from './email/templates';
import { RESEND_URL, devMailboxSender, resendSender } from './email/send';
import { applyMigrations, memoryD1 } from './test/d1';
import { BRAND } from '../src/brand';

describe('the sign-in code email (D-187)', () => {
  const email = signInCodeEmail('person@example.test', '042917', 10);

  it('puts the code in the subject and both parts, with how long it works', () => {
    expect(email.subject).toBe(`042917 is your ${BRAND.name} code`);
    expect(email.text).toContain('    042917');
    expect(email.text).toContain('It works once, for 10 minutes.');
    expect(email.html).toContain('>042917<');
    expect(email.html).toContain('lang="en-GB"');
  });

  it('says what to do if you did not ask, and never to share it', () => {
    expect(email.text).toContain('If you did not ask for a code, you can ignore this email.');
    expect(email.text).toContain('Never share this code.');
  });

  it('asks you to click nothing, and is plain British English without dashes', () => {
    expect(email.html).not.toMatch(/<a\s|<img\s|https?:/);
    expect(email.text).not.toMatch(/https?:/);
    expect(`${email.text}${email.html}`).not.toMatch(/[–—]/);
    expect(email.text).not.toMatch(/\b(color|center|organize)\b/i);
  });

  it('refuses anything that is not six digits', () => {
    expect(() => signInCodeEmail('a@example.test', '12345', 10)).toThrow();
    expect(() => signInCodeEmail('a@example.test', '<b>1</b>', 10)).toThrow();
  });
});

describe('sending it', () => {
  it('posts to Resend with the key, the sender and both parts', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })));
    await resendSender('re_test', 'Test sender <sign-in@example.test>', fetchImpl).send(signInCodeEmail('a@example.test', '123456', 10));
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(RESEND_URL);
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer re_test');
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({ from: 'Test sender <sign-in@example.test>', to: ['a@example.test'], subject: `123456 is your ${BRAND.name} code` });
  });

  it('says so when Resend refuses, without the address', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response('{}', { status: 422 })));
    await expect(resendSender('re_test', 'x', fetchImpl).send(signInCodeEmail('a@example.test', '123456', 10))).rejects.toThrow('(422)');
  });

  it('keeps it in the dev mailbox in development', async () => {
    const db = memoryD1();
    applyMigrations(db);
    const lines: string[] = [];
    await devMailboxSender(db, (line) => lines.push(line)).send(signInCodeEmail('A@Example.test', '123456', 10));
    const row = await db.prepare('SELECT recipient, subject FROM dev_mailbox').first<{ recipient: string; subject: string }>();
    expect(row).toEqual({ recipient: 'a@example.test', subject: `123456 is your ${BRAND.name} code` });
    expect(lines[0]).toContain('[dev mailbox]');
  });
});
