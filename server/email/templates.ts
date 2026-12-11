/**
 * The emails the service sends (D-187), in plain British English.
 *
 * Only one so far: the sign-in code, which is also what confirms it is you
 * before deleting an account or adding a passkey. Each has a plain text part,
 * which is what many people read, and a simple HTML part with the code large
 * enough to read at a glance. No images, links or tracking: a code email that
 * asks you to click nothing is harder to imitate.
 */

import { BRAND } from '../../src/brand';

export type Email = {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
};

export const PRODUCT = BRAND.name;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function signInCodeEmail(to: string, code: string, minutes: number): Email {
  if (!/^\d{6}$/.test(code)) throw new Error('A sign-in code is six digits.');
  const subject = `${code} is your ${PRODUCT} code`;
  const text = [
    'Hello,',
    '',
    `Your code for ${PRODUCT} is:`,
    '',
    `    ${code}`,
    '',
    `Type it where you asked for it. It works once, for ${minutes} minutes.`,
    '',
    'If you did not ask for a code, you can ignore this email. Nobody can sign in without the code, and nothing changes.',
    '',
    `Never share this code. ${PRODUCT} will never ask you for it.`,
    '',
    PRODUCT,
  ].join('\n');
  const html = `<!doctype html>
<html lang="en-GB">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f7f2ea;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#2a2420;">
  <div style="max-width:440px;margin:0 auto;background:#ffffff;border:1px solid #e6ddd0;border-radius:16px;padding:28px;">
    <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">Hello,</p>
    <p style="margin:0 0 12px;font-size:15px;line-height:1.5;">Your code for ${PRODUCT} is:</p>
    <p style="margin:0 0 16px;font-size:34px;font-weight:700;letter-spacing:8px;font-family:ui-monospace,Menlo,Consolas,monospace;" data-code>${code}</p>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">Type it where you asked for it. It works once, for ${minutes} minutes.</p>
    <p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#6b6058;">If you did not ask for a code, you can ignore this email. Nobody can sign in without the code, and nothing changes.</p>
    <p style="margin:0;font-size:13px;line-height:1.5;color:#6b6058;">Never share this code. ${PRODUCT} will never ask you for it.</p>
  </div>
  <p style="max-width:440px;margin:16px auto 0;font-size:12px;color:#6b6058;text-align:center;">${PRODUCT}</p>
</body>
</html>`;
  return { to, subject, text, html };
}
