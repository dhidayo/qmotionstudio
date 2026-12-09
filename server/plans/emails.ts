/**
 * The trial's day-5 reminder email (D-188): plain words, one link, sent by
 * the accounts service's email sender (D-187) from the daily job.
 */

export type Email = { readonly subject: string; readonly text: string; readonly html: string };

function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function formatDay(ms: number): string {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(ms);
}

/** Where "Order Pro" goes: the order form (D-190), with Pro chosen. */
export function orderProUrl(appUrl: string): string {
  return `${appUrl.replace(/\/+$/, '')}/order?plan=pro&billing=monthly&from=trial`;
}

export function trialReminderEmail(input: { readonly endsAt: number; readonly appUrl: string }): Email {
  const day = formatDay(input.endsAt);
  const link = orderProUrl(input.appUrl);
  const subject = 'Your Pro trial ends in two days';
  const lines = [
    `Your free Pro trial of Q Motion Studio ends in two days, on ${day}.`,
    'After that your account goes back to Free by itself. Nothing is charged, because no card was taken.',
    'To keep Pro (no watermark, longer videos and pictures up to 4K), order it here:',
    link,
    'If you have more than 1 GB in cloud storage when the trial ends, your files stay readable for 30 days, but new uploads wait until you upgrade.',
  ];
  const text = `${lines.join('\n\n')}\n`;
  const html = [
    '<!doctype html><html lang="en-GB"><body style="font-family: system-ui, sans-serif; line-height: 1.5; color: #1f1a17;">',
    `<p>Your free Pro trial of Q Motion Studio ends in two days, on <strong>${escape(day)}</strong>.</p>`,
    `<p>${escape(lines[1] ?? '')}</p>`,
    `<p>${escape(lines[2] ?? '')}</p>`,
    `<p><a href="${escape(link)}">Order Pro</a></p>`,
    `<p style="color: #5c534d;">${escape(lines[4] ?? '')}</p>`,
    '</body></html>',
  ].join('');
  return { subject, text, html };
}
