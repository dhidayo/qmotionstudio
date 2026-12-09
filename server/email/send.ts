import type { D1Database } from '../env';
import type { Email } from './templates';

/**
 * Sending email (D-187), two ways behind one shape.
 *
 * In production, Resend's HTTP API over `fetch`: no SDK, nothing that needs
 * Node, a few milliseconds of the Worker's time. In development, a mailbox
 * kept in the local D1 database and printed to the terminal, which the dev
 * route (server/dev.ts) shows. Which one is chosen by the build
 * (server/app.ts): the development mailbox is not in a production build.
 */
export interface EmailSender {
  send(email: Email): Promise<void>;
}

export const RESEND_URL = 'https://api.resend.com/emails';

export function resendSender(apiKey: string, from: string, fetchImpl: typeof fetch = fetch): EmailSender {
  return {
    async send(email) {
      const response = await fetchImpl(RESEND_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
      });
      if (!response.ok) {
        // The address is left out of the log; the status says enough to act on.
        throw new Error(`The email service refused the message (${response.status}).`);
      }
    },
  };
}

export function devMailboxSender(db: D1Database, log: (line: string) => void): EmailSender {
  return {
    async send(email) {
      await db
        .prepare('INSERT INTO dev_mailbox (id, at, recipient, subject, text, html) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), Date.now(), email.to.toLowerCase(), email.subject, email.text, email.html)
        .run();
      log(`[dev mailbox] to ${email.to}: ${email.subject}`);
    },
  };
}
