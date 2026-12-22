import type { SheetOptions } from './SignInSheet';

/**
 * Every Sign in in the app goes through here (D-177, D-187): the landing
 * page's, the account menu's and the export's. It opens the sign-in sheet
 * and resolves true once the person is signed in, false if they close it.
 *
 * The sheet is its own small React root on the page, so the landing page and
 * the studio open the same one without either having to hold a place for it,
 * and its code (and Better Auth's client) is fetched only when someone first
 * asks to sign in.
 */

export type SignInRequest = {
  /** "Sign in to export": the export's Pro features, already in words. */
  readonly features?: string;
  /** Leaves the page for Google. The studio saves the project first; elsewhere a plain visit. */
  readonly leave?: (url: string) => void;
  /** Where Google brings the person back to: this site's own path, such as the order form with its choices (D-190). */
  readonly returnTo?: string;
  /** The sheet's title and line, where the default "Sign in" does not say why. */
  readonly title?: string;
  readonly note?: string;
};

/** Only a path on this site: never another site's address. */
function ownPath(path: string | undefined): string {
  return path !== undefined && path.startsWith('/') && !path.startsWith('//') ? path : '/studio';
}

let open: Promise<boolean> | null = null;

function mount(options: SheetOptions): Promise<boolean> {
  // The button that opened the sheet gets focus back when it closes (D-231, WCAG 2.4.3), if it is still there.
  const opener = open === null ? document.activeElement : null;
  open ??= Promise.all([import('./SignInSheet'), import('react'), import('react-dom/client')])
    .then(([{ SignInSheet, SignInBoundary }, React, { createRoot }]) => new Promise<boolean>((resolve) => {
      const host = document.createElement('div');
      host.dataset['signInHost'] = '';
      document.body.appendChild(host);
      const root = createRoot(host);
      const done = (signedIn: boolean): void => {
        root.unmount();
        host.remove();
        open = null;
        returnFocus(opener);
        resolve(signedIn);
      };
      // An error inside says so, with Reload, rather than leaving a blank page (D-205).
      root.render(React.createElement(SignInBoundary, { onClose: () => { done(false); } }, React.createElement(SignInSheet, { options, onDone: done })));
    }))
    .catch((error: unknown) => {
      // The sheet's code did not download (offline before it was ever fetched).
      console.error('Could not open the sign-in sheet.', error);
      open = null;
      window.alert("You're offline. Signing in needs a connection; everything else in the studio works offline.");
      return false;
    });
  return open;
}

/** Focus back on `opener` once the sheet has gone, unless something else already took it. */
export function returnFocus(opener: Element | null): void {
  if (!(opener instanceof HTMLElement) || !opener.isConnected || opener === document.body) return;
  const now = document.activeElement;
  if (now !== null && now !== document.body) return;
  opener.focus();
}

const NOTE = 'Use Google, a code sent to your email, or a passkey. Your designs stay on this device either way.';

export function requestSignIn(request: SignInRequest = {}): Promise<boolean> {
  const leave = request.leave ?? ((url: string) => { location.assign(url); });
  if (request.features !== undefined) {
    return mount({
      mode: 'sign-in',
      title: 'Sign in to export',
      note: `This export uses Pro features (${request.features}). Sign in to export it. Your design stays just as it is.`,
      returnTo: '/studio',
      leave,
    });
  }
  return mount({ mode: 'sign-in', title: request.title ?? 'Sign in', note: request.note ?? NOTE, returnTo: ownPath(request.returnTo), leave });
}

/**
 * Before deleting the account or adding a passkey (D-187): the server wants a
 * sign-in from the last few minutes, so this asks for a fresh code or a
 * passkey, and resolves true once there is one.
 */
export function confirmItIsYou(email: string, what: string): Promise<boolean> {
  return mount({
    mode: 'confirm',
    title: 'Confirm it is you',
    note: `To ${what}, sign in again with a code or your passkey.`,
    email,
    returnTo: '/studio',
    leave: (url) => { location.assign(url); },
  });
}
