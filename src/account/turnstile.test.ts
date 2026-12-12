import { describe, expect, it } from 'vitest';
import { isCaptchaHost, turnstileToken } from './turnstile';

/**
 * "Send a new code" showed a blank page (D-205): on the code step the sheet's
 * box for the check was not drawn, so the page's body was handed over
 * instead, and emptied. The check now takes only its own box.
 */
describe('turnstileToken', () => {
  it('refuses when there is no box for the check, and empties nothing', async () => {
    await expect(turnstileToken(null)).rejects.toThrow(/no place/);
  });

  it('refuses any element that is not the sheet\'s own box, such as the page\'s body', async () => {
    let emptied = false;
    const body = { dataset: {} as DOMStringMap, replaceChildren: () => { emptied = true; } } as unknown as HTMLElement;
    await expect(turnstileToken(body)).rejects.toThrow(/no place/);
    expect(emptied).toBe(false);
  });

  it('takes the sheet\'s own box', async () => {
    const box = { dataset: { captcha: '' } as DOMStringMap, replaceChildren: () => undefined } as unknown as HTMLElement;
    // The test site key: Cloudflare's dummy token, with no script fetched.
    await expect(turnstileToken(box)).resolves.toBe('XXXX.DUMMY.TOKEN.XXXX');
  });
});

describe('isCaptchaHost', () => {
  it('is the element marked data-captcha, and nothing else', () => {
    expect(isCaptchaHost({ dataset: { captcha: '' } })).toBe(true);
    expect(isCaptchaHost({ dataset: {} })).toBe(false);
    expect(isCaptchaHost(null)).toBe(false);
    expect(isCaptchaHost(undefined)).toBe(false);
  });
});
