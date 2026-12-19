import { Component, useEffect, useId, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { useLayout } from '@/ui/shell/useLayout';
import { readInputCaps } from '@/ui/shell/platform';
import { Icon } from '@/ui/mobile/Icon';
import { SignInNotice } from '@/ui/shell/LegalLinks';
import { refreshAccount } from './account';
import { SECURITY_CHECK, sendCode, signInWithCode, startGoogle } from './api';
import { suggestEmail } from './emailTypos';
import { NameForm } from './NameStep';
import { passkeysSupported, signInWithPasskey } from './passkeys';
import { forgetKeptEmail, keepEmail, keptEmail, reloadKeepingEmail } from './securityReload';
import { turnstileToken } from './turnstile';

/**
 * The sign-in sheet (D-187): Google, a code by email, or a passkey.
 *
 * One window for every way in: the landing page's Sign in, the account
 * menu's, and Export of something Pro (D-177). A sheet rising from the bottom
 * on a phone, a window in the middle on a computer, on the shared frame
 * (D-178): the title and one line under it, then the ways to sign in, the
 * main one (the code) in ink. No passwords anywhere.
 *
 * "Confirm it is you" is the same sheet before deleting the account or adding
 * a passkey: the server asks for a sign-in from the last few minutes, so it
 * offers a fresh code to the account's own address, or a passkey, and no
 * Google (whose round trip would leave the page).
 *
 * Offline it says so at once, and nothing in it waits for a network that is
 * not there; the studio behind it works as before.
 *
 * Signing in carries the notice every sign-in shows (D-194,
 * docs/legal/form-consents.md): "By continuing you agree to the Terms and
 * confirm you have read the Privacy policy", under the ways in and before any
 * of them is pressed. A notice, not a checkbox, and never marketing. An error
 * is tied to the field it is about, and the code field takes a pasted code.
 */

export type SheetOptions = {
  readonly mode: 'sign-in' | 'confirm';
  readonly title: string;
  readonly note: ReactNode;
  /** Confirm: the account's address, which the code goes to. */
  readonly email?: string;
  /** Where Google brings the person back to. */
  readonly returnTo: string;
  /** Leaves the page for Google: the studio saves the project first. */
  readonly leave: (url: string) => void;
};

/** The steps: the ways in, the emailed code, and (D-205) a name for an account that has none. */
type Step = 'start' | 'code' | 'name';

const CODE_MINUTES = 10;

export function SignInSheet({ options, onDone }: { readonly options: SheetOptions; readonly onDone: (signedIn: boolean) => void }): React.JSX.Element {
  const confirm = options.mode === 'confirm';
  const phone = useLayout() === 'phone';
  const titleId = useId();
  const noteId = useId();
  const errorId = useId();
  const box = useRef<HTMLDivElement>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const codeField = useRef<HTMLInputElement>(null);
  const captchaHost = useRef<HTMLDivElement>(null);

  const [step, setStep] = useState<Step>('start');
  // An address typed before the page reloaded past a security check (D-209), filled in again.
  const [email, setEmail] = useState(() => options.email ?? (confirm ? '' : keptEmail() ?? ''));
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<null | 'code' | 'verify' | 'google' | 'passkey'>(null);
  const [error, setErrorText] = useState<string | null>(null);
  /** The error is a security check in front of the service (D-204): a reload is the way past it. */
  const [reloadable, setReloadable] = useState(false);
  const setError = (message: string | null): void => { setErrorText(message); setReloadable(false); };
  /** `typed`: the address the action used, when it is not yet the field's (a suggestion just taken). */
  const fail = (outcome: { readonly code: string; readonly message: string }, typed: string = email): void => {
    setErrorText(outcome.message);
    setReloadable(outcome.code === SECURITY_CHECK);
    // Only an address typed so far (D-209): the page reloads itself past the check, once, and the address is kept.
    if (outcome.code === SECURITY_CHECK && step === 'start' && !confirm) reloadKeepingEmail(typed);
  };
  /** The Reload button: the address typed so far comes back with the page (D-209). */
  const reloadPage = (): void => {
    if (step === 'start' && !confirm) keepEmail(email.trim());
    location.reload();
  };
  const [notice, setNotice] = useState<string | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  /** "Did you mean name@gmail.com?" (D-205): the address as probably meant, asked before a code is sent. */
  const [suggestion, setSuggestion] = useState<string | null>(null);
  /** An address the person chose to keep as typed, despite the question. */
  const [kept, setKept] = useState<string | null>(null);

  /**
   * Every press runs through here (D-205): anything that throws is said in
   * the sheet and the buttons come back, instead of a promise nobody caught
   * leaving the sheet stuck.
   */
  const run = (task: () => Promise<void>): void => {
    task().catch((thrown: unknown) => {
      console.error('Sign-in failed.', thrown);
      setBusy(null);
      setError(navigator.onLine ? 'Something went wrong. Try again.' : "You're offline. Signing in needs a connection.");
    });
  };

  // Closed on the name step, the person is signed in all the same: only the name was skipped.
  const cancel = (): void => {
    if (step === 'name') { onDone(true); return; }
    if (busy === null || busy === 'code') onDone(false);
  };
  useDialogFocus(box, { onEscape: cancel });

  // The kept address is used once (D-209): taken here, after the first draw, so a second draw in development still finds it.
  useEffect(() => { forgetKeptEmail(); }, []);

  useEffect(() => {
    const on = (): void => { setOnline(true); };
    const off = (): void => { setOnline(false); };
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  // A keyboard goes straight to the field; a phone waits to be asked, so its keyboard does not cover the sheet.
  useEffect(() => {
    if (!readInputCaps().keyboard) return;
    if (step === 'code') codeField.current?.focus();
    else if (!confirm) emailField.current?.focus();
  }, [step, confirm]);

  /** `askName`: after a code, the way a new account is made, an account with no name is asked for one. */
  const finish = async (askName = false): Promise<void> => {
    const state = await refreshAccount();
    if (state.status === 'signed-in') {
      // An account made by an emailed code has no name yet (D-205): ask, skippable. A passkey's account is not new.
      if (askName && !confirm && state.account.name.trim() === '') { setBusy(null); setError(null); setNotice(null); setStep('name'); return; }
      onDone(true);
      return;
    }
    setBusy(null);
    setError('You are signed in, but we could not load your account. Try again.');
  };

  /** `use`: the address to send to, when a suggestion was taken or kept; otherwise the field's. */
  const requestCode = async (again = false, use?: string): Promise<void> => {
    setError(null);
    setNotice(null);
    setSuggestion(null);
    const address = (use ?? email).trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) {
      setError('Type your email address, like name@example.com.');
      emailField.current?.focus();
      return;
    }
    // A likely typo of a common provider (D-205): asked once, before the code goes where nobody reads it.
    const meant = confirm || again ? null : suggestEmail(address);
    if (meant !== null && use === undefined && kept !== address.toLowerCase()) {
      setSuggestion(meant);
      return;
    }
    setBusy('code');
    let token: string;
    try {
      // The sheet's own box for the check, drawn on every step: never the page's body (D-205).
      token = await turnstileToken(captchaHost.current);
    } catch {
      setBusy(null);
      setError(navigator.onLine ? 'We could not check that it is you asking. Try again.' : "You're offline. Signing in needs a connection.");
      return;
    }
    const sent = await sendCode(address, token);
    setBusy(null);
    if (!sent.ok) { fail(sent, address); return; }
    setCode('');
    setStep('code');
    if (again) setNotice(`A new code is on its way to ${address}.`);
  };

  const verify = async (): Promise<void> => {
    setError(null);
    setNotice(null);
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) { setError('The code is the 6 digits in the email.'); codeField.current?.focus(); return; }
    setBusy('verify');
    const result = await signInWithCode(email.trim(), digits);
    if (!result.ok) { setBusy(null); fail(result); codeField.current?.select(); return; }
    await finish(true);
  };

  const google = async (): Promise<void> => {
    setError(null);
    setBusy('google');
    const result = await startGoogle(options.returnTo);
    if (!result.ok) { setBusy(null); fail(result); return; }
    // Google's own page, then back to `returnTo`; the state and PKCE are in its address and a cookie.
    options.leave(result.data.url);
  };

  const passkey = async (): Promise<void> => {
    setError(null);
    setBusy('passkey');
    const result = await signInWithPasskey();
    if (!result.ok) { setBusy(null); fail(result); return; }
    await finish();
  };

  const offline = !online;
  const button = phone ? 'min-h-11 text-[15px]' : 'min-h-10 text-[13.5px]';
  const field = `ui-field w-full px-3 ${phone ? 'min-h-11 text-[16px]' : 'min-h-10 text-[14px]'}`;

  return (
    <div
      className="scrim fixed inset-0 z-[80] flex flex-col justify-end sm:items-center sm:justify-center sm:p-4"
      onClick={(event) => { if (event.target === event.currentTarget) cancel(); }}
      // Keys typed here are the sheet's: none reaches the editor behind it.
      onKeyDown={(event) => { event.stopPropagation(); }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={noteId}
        data-sign-in-sheet={options.mode}
        data-step={step}
        className="glass ui-dialog ui-picker text-ink sm:w-[420px]"
      >
        <div className="ui-dialog-head">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className={`ui-dialog-title ${phone ? 'text-[19px]' : 'text-[17px]'}`}>
              {step === 'code' ? 'Check your email' : step === 'name' ? 'What should we call you?' : options.title}
            </h2>
            <div id={noteId} className={`ui-dialog-note space-y-1 ${phone ? 'text-[14px]' : 'text-[12.5px]'}`}>
              {step === 'code' ? (
                <>
                  <p className="m-0">We sent a 6-digit code to <strong className="text-ink [overflow-wrap:anywhere]" data-code-sent-to>{email.trim()}</strong>. It works for {CODE_MINUTES} minutes.</p>
                  {!confirm && (
                    <p className="m-0">
                      Wrong address?{' '}
                      <button
                        type="button"
                        data-change-email
                        disabled={busy !== null}
                        onClick={() => {
                          setStep('start');
                          setError(null);
                          setNotice(null);
                          requestAnimationFrame(() => { emailField.current?.focus(); emailField.current?.select(); });
                        }}
                        className={`inline-flex items-center font-semibold text-ink underline underline-offset-2 ${phone ? 'min-h-11' : 'min-h-6'}`}
                      >
                        Change it
                      </button>
                    </p>
                  )}
                </>
              ) : step === 'name' ? (
                <p className="m-0">You are signed in. Add your name so your team knows who you are, or skip it for now.</p>
              ) : options.note}
            </div>
          </div>
          <button type="button" aria-label="Close" onClick={cancel} className={`ui-iconbtn ${phone ? 'ui-close size-11' : 'pointer-coarse:ui-close'}`}>
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="ui-dialog-body flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain">
          {offline && (
            <p role="status" data-offline className="m-0 rounded-md bg-sunk px-3 py-2.5 text-[13px] text-ink">
              You&apos;re offline. Signing in needs a connection. Everything else in the studio works offline, and your projects stay on this device.
            </p>
          )}
          {error !== null && (
            <div className="flex flex-col gap-2">
              <p id={errorId} role="alert" data-sign-in-error className="m-0 rounded-md px-3 py-2 text-[13px]" style={{ color: 'var(--c-danger)', background: 'color-mix(in srgb, var(--c-danger) 9%, transparent)' }}>
                {error}
              </p>
              {reloadable && (
                // The site's security check answered instead of the account service (D-204): a fresh page passes it again.
                <button type="button" data-sign-in-reload onClick={reloadPage} className={`ui-btn ui-btn--secondary w-full ${button}`}>
                  Reload the page
                </button>
              )}
            </div>
          )}
          {notice !== null && <p role="status" className="m-0 text-[13px] text-ink-muted">{notice}</p>}

          {step === 'start' ? (
            <>
              {!confirm && (
                <>
                  <button
                    type="button"
                    data-google
                    disabled={offline || busy !== null}
                    onClick={() => { run(google); }}
                    className={`ui-btn ui-btn--secondary w-full gap-2.5 font-medium ${button}`}
                  >
                    <GoogleMark />
                    {busy === 'google' ? 'Opening Google…' : 'Continue with Google'}
                  </button>
                  <div className="flex items-center gap-3 text-[12px] text-ink-faint" aria-hidden>
                    <span className="h-px flex-1 bg-edge" />or<span className="h-px flex-1 bg-edge" />
                  </div>
                </>
              )}

              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => { event.preventDefault(); run(() => requestCode()); }}
                noValidate
              >
                {confirm ? (
                  <p className="m-0 text-[13px] text-ink-muted">We will email a code to <strong className="text-ink">{email}</strong>.</p>
                ) : (
                  <>
                    <label htmlFor={`${titleId}-email`} className="text-[12.5px] font-medium text-ink">Email</label>
                    <input
                      ref={emailField}
                      id={`${titleId}-email`}
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="name@example.com"
                      value={email}
                      onChange={(event) => { setEmail(event.target.value); setSuggestion(null); }}
                      aria-invalid={error !== null ? true : undefined}
                      aria-describedby={error !== null ? errorId : undefined}
                      className={field}
                    />
                  </>
                )}
                {suggestion !== null && (
                  // Before the code is sent (D-205): one tap to fix it, or keep it as typed.
                  <div role="group" aria-labelledby={`${titleId}-meant`} data-email-suggestion className="flex flex-col gap-2 rounded-md bg-sunk px-3 py-2.5">
                    <p id={`${titleId}-meant`} className="m-0 text-[13.5px] text-ink [overflow-wrap:anywhere]">
                      Did you mean <strong data-suggested-email>{suggestion}</strong>?
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        data-use-suggestion
                        disabled={offline || busy !== null}
                        onClick={() => { setEmail(suggestion); run(() => requestCode(false, suggestion)); }}
                        className={`ui-btn ui-btn--primary flex-1 ${button}`}
                      >
                        Yes, use it
                      </button>
                      <button
                        type="button"
                        data-keep-email
                        disabled={offline || busy !== null}
                        onClick={() => { const typed = email.trim(); setKept(typed.toLowerCase()); run(() => requestCode(false, typed)); }}
                        className={`ui-btn ui-btn--secondary flex-1 ${button}`}
                      >
                        No, keep {email.trim()}
                      </button>
                    </div>
                  </div>
                )}
                {suggestion === null && (
                  <button
                    type="submit"
                    data-send-code
                    disabled={offline || busy !== null}
                    className={`ui-btn ui-btn--primary w-full ${button}`}
                  >
                    {busy === 'code' ? 'Sending…' : 'Email me a code'}
                  </button>
                )}
              </form>

              {passkeysSupported() && (
                <button
                  type="button"
                  data-passkey
                  disabled={offline || busy !== null}
                  onClick={() => { run(passkey); }}
                  className={`ui-btn ui-btn--secondary w-full gap-2 font-medium ${button}`}
                >
                  <KeyMark />
                  {busy === 'passkey' ? 'Waiting for your passkey…' : 'Use a passkey'}
                </button>
              )}

              <p className="m-0 text-[12px] text-ink-muted">
                {confirm
                  ? 'This checks it is you before a change that cannot be undone.'
                  : 'No passwords. Your projects stay on this device whether or not you sign in.'}
              </p>
              {!confirm && <SignInNotice className="m-0 text-[12px] text-ink-muted" />}
            </>
          ) : step === 'name' ? (
            <NameForm compact={!phone} autoFocus={readInputCaps().keyboard} onDone={() => { onDone(true); }} />
          ) : (
            <form
              className="flex flex-col gap-2"
              onSubmit={(event) => { event.preventDefault(); run(verify); }}
              noValidate
            >
              <label htmlFor={`${titleId}-code`} className="text-[12.5px] font-medium text-ink">Code</label>
              <input
                ref={codeField}
                id={`${titleId}-code`}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                placeholder="123456"
                value={code}
                onChange={(event) => { setCode(event.target.value.replace(/\D/g, '').slice(0, 6)); }}
                aria-invalid={error !== null ? true : undefined}
                aria-describedby={error !== null ? errorId : undefined}
                className={`${field} tabular tracking-[0.3em]`}
              />
              <button type="submit" data-verify-code disabled={offline || busy !== null} className={`ui-btn ui-btn--primary w-full ${button}`}>
                {busy === 'verify' ? 'Checking…' : confirm ? 'Confirm' : 'Sign in'}
              </button>
              <div className="flex flex-wrap justify-between gap-2 pt-1">
                <button type="button" data-resend disabled={offline || busy !== null} onClick={() => { run(() => requestCode(true)); }} className={`ui-btn ui-btn--quiet px-2 text-[13px] ${phone ? 'min-h-11' : 'min-h-8'}`}>
                  Send a new code
                </button>
              </div>
              <p className="m-0 text-[12px] text-ink-muted">Not there? Check your junk folder. The newest code is the one that works.</p>
            </form>
          )}
          {/*
            * Cloudflare's check, when it needs a tick; empty otherwise. Drawn on
            * every step (D-205): "Send a new code" on the code step once found
            * none, handed the check the page's body instead, and it emptied it.
            */}
          <div ref={captchaHost} data-captcha className="empty:hidden" />
        </div>
      </div>
    </div>
  );
}

/** Google's "G", in its own colours, as its sign-in guidelines ask. */
function GoogleMark(): React.JSX.Element {
  return (
    <svg aria-hidden width={18} height={18} viewBox="0 0 48 48">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function KeyMark(): React.JSX.Element {
  return (
    <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="15" r="4" />
      <path d="M10.8 12.2 20 3M16 7l3 3M18 5l2 2" />
    </svg>
  );
}

/**
 * Around the sheet (D-205): an error while drawing it shows a short message
 * with Reload and Close, never a blank page. The sheet is its own React root
 * over the page (./signIn.ts), so without this an error there left a white
 * box over the page, or nothing at all.
 */
export class SignInBoundary extends Component<{ readonly children?: ReactNode; readonly onClose: () => void }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('The sign-in window stopped with an error.', error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="scrim fixed inset-0 z-[80] flex flex-col justify-end sm:items-center sm:justify-center sm:p-4">
        <div role="alertdialog" aria-modal="true" aria-labelledby="sign-in-failed-title" aria-describedby="sign-in-failed-note" data-sign-in-failed className="glass ui-dialog ui-picker text-ink sm:w-[420px]">
          <div className="ui-dialog-head">
            <div className="min-w-0 flex-1">
              <h2 id="sign-in-failed-title" className="ui-dialog-title text-[17px]">Signing in stopped</h2>
              <p id="sign-in-failed-note" className="ui-dialog-note m-0 text-[13px]">
                Something went wrong in the sign-in window. Reload the page to try again. Your projects stay on this device.
              </p>
            </div>
          </div>
          <div className="ui-dialog-body flex flex-col gap-2">
            <button type="button" data-sign-in-failed-reload onClick={() => { location.reload(); }} className="ui-btn ui-btn--primary min-h-11 w-full">
              Reload
            </button>
            <button type="button" onClick={this.props.onClose} className="ui-btn ui-btn--secondary min-h-11 w-full">
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }
}
