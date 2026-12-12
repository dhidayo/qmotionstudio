/**
 * Cloudflare Turnstile in the sign-in sheet (D-187): the check that a person,
 * not a script, asked for a code to be emailed.
 *
 * Mostly invisible: Cloudflare shows a box to tick only when it is unsure.
 * Its script is fetched only when the sheet asks for a code, never with the
 * app. With Cloudflare's public test site key, whose every check passes and
 * hands over the same token, no script is fetched at all and that token is
 * used directly: the local suite runs offline, and it is the same answer.
 */

export const TEST_SITE_KEY = '1x00000000000000000000AA';
export const TEST_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

const configured: unknown = import.meta.env.VITE_TURNSTILE_SITE_KEY;
export const SITE_KEY: string = typeof configured === 'string' && configured !== '' ? configured : TEST_SITE_KEY;

type TurnstileApi = {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
};

declare global {
  interface Window { turnstile?: TurnstileApi }
}

let loading: Promise<TurnstileApi> | null = null;

function load(): Promise<TurnstileApi> {
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    if (window.turnstile) { resolve(window.turnstile); return; }
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => { if (window.turnstile) resolve(window.turnstile); else reject(new Error('Turnstile did not start.')); };
    script.onerror = () => { loading = null; reject(new Error('Turnstile could not be loaded.')); };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * A fresh token for one request (each works once). Shows Cloudflare's box in
 * `host` if it needs a tick, and resolves when it has an answer.
 *
 * `host` is emptied first, so it must be the sheet's own small box and
 * nothing else (D-205): "Send a new code" once passed the whole page's body
 * when the box was not drawn, and emptying it left a blank white page.
 * Without its box it refuses, rather than draw anywhere else.
 */
export async function turnstileToken(host: HTMLElement | null): Promise<string> {
  if (!isCaptchaHost(host)) throw new Error('The security check has no place to show.');
  if (SITE_KEY === TEST_SITE_KEY) return TEST_TOKEN;
  const api = await load();
  return new Promise<string>((resolve, reject) => {
    host.replaceChildren();
    const id = api.render(host, {
      sitekey: SITE_KEY,
      appearance: 'interaction-only',
      callback: (token: string) => { resolve(token); setTimeout(() => { api.remove(id); }, 0); },
      'error-callback': () => { reject(new Error('Turnstile failed.')); api.remove(id); },
      'expired-callback': () => { api.reset(id); },
    });
  });
}

/** Only the sheet's own box (`data-captcha`) may be emptied for the check: never the page's body or root. */
export function isCaptchaHost(host: { readonly dataset?: DOMStringMap } | null | undefined): host is HTMLElement {
  return host !== null && host !== undefined && host.dataset !== undefined && 'captcha' in host.dataset;
}
