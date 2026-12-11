import { useEffect, useId, useRef, useState } from 'react';
import { refreshAccount } from '@/account/account';
import { call } from '@/account/api';
import { addPasskey, signInWithPasskey } from '@/account/passkeys';
import type { Whoami } from './AdminConsole';
import { Problem } from './ui';
import { BRAND } from '@/brand';

/**
 * What an admin sees before the console when the sign-in is not a passkey
 * (D-189, the owner's addition). The server refuses every admin call to such
 * a session; these screens only say how to get in.
 */

/** A name for a new passkey, so the list can tell them apart: "Passkey, 9 Dec 2026". */
export function passkeyName(): string {
  return `Passkey, ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(Date.now())}`;
}

function Gate({ title, children, testId }: { readonly title: string; readonly children: React.ReactNode; readonly testId: string }): React.JSX.Element {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <main className="adm adm-gate" data-admin-gate={testId}>
      <div className="adm-gate-box">
        <p className="adm-brand">{BRAND.name} <span>Admin</span></p>
        <h1 ref={heading} tabIndex={-1} className="adm-h1 mt-4">{title}</h1>
        {children}
      </div>
    </main>
  );
}

/** Signed in as an admin, but by an emailed code or Google. */
export function PasskeyRequired({ email, onDone }: { readonly email: string; readonly onDone: () => void }): React.JSX.Element {
  const id = useId();
  const [busy, setBusy] = useState<'sign-in' | 'add' | 'code' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [code, setCode] = useState('');

  const signIn = async (): Promise<void> => {
    setBusy('sign-in');
    setProblem(null);
    const result = await signInWithPasskey();
    setBusy(null);
    if (!result.ok) { setProblem(result.message); return; }
    await refreshAccount();
    onDone();
  };

  return (
    <Gate title="The admin console needs a passkey" testId="passkey-required">
      <p className="adm-gate-lede">The admin console needs a passkey. Sign in with your passkey.</p>
      <p className="adm-note">
        You are signed in as {email} with an emailed code or Google. That is enough for the studio, but not for the console.
      </p>
      <div className="adm-actions">
        <button type="button" className="ui-btn ui-btn--primary" disabled={busy !== null} onClick={() => { void signIn(); }} data-passkey-sign-in>
          {busy === 'sign-in' ? 'Waiting for your passkey…' : 'Sign in with your passkey'}
        </button>
      </div>
      {problem !== null && <div className="mt-3"><Problem text={problem} /></div>}

      <section className="adm-gate-more" aria-labelledby={`${id}-first`}>
        <h2 id={`${id}-first`} className="adm-h3">No passkey yet?</h2>
        <p className="adm-note">
          Add one on this device now. Your first passkey can be added from any sign-in; after that, only a passkey can add another.
        </p>
        <button
          type="button"
          className="ui-btn ui-btn--secondary"
          disabled={busy !== null}
          data-add-first-passkey
          onClick={() => {
            setBusy('add');
            setProblem(null);
            void addPasskey(passkeyName()).then(async (added) => {
              if (!added.ok) { setBusy(null); setProblem(added.message); return; }
              await signIn();
            });
          }}
        >{busy === 'add' ? 'Adding your passkey…' : 'Add a passkey on this device'}</button>
      </section>

      <section className="adm-gate-more" aria-labelledby={`${id}-lost`}>
        <h2 id={`${id}-lost`} className="adm-h3">Lost your passkeys?</h2>
        <form
          className="adm-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (code.trim() === '') { setProblem('Type one of your recovery codes.'); return; }
            setBusy('code');
            setProblem(null);
            void call<{ ok: boolean }>('/admin-recovery/sign-in', { body: { code: code.trim() } }).then(async (result) => {
              setBusy(null);
              if (!result.ok) { setProblem(result.message); return; }
              setCode('');
              await refreshAccount();
              onDone();
            });
          }}
        >
          <label className="adm-field" htmlFor={`${id}-code`}>
            <span>Use a recovery code instead</span>
            <input
              id={`${id}-code`}
              className="ui-field adm-mono"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="XXXX-XXXX-XXXX"
              value={code}
              onChange={(e) => { setCode(e.target.value); }}
              data-recovery-code
            />
            <small>Each code works once. You will be asked to add a new passkey straight away.</small>
          </label>
          <div><button type="submit" className="ui-btn ui-btn--secondary" disabled={busy !== null}>Use recovery code</button></div>
        </form>
      </section>
      <p className="mt-5"><a href="/studio" className="adm-link">Go to the studio</a></p>
    </Gate>
  );
}

/** In by a recovery code: a new passkey first, then a sign-in with it. */
export function NewPasskeyRequired({ who, onDone }: { readonly who: Whoami; readonly onDone: () => void }): React.JSX.Element {
  const [step, setStep] = useState<'add' | 'sign-in'>('add');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Gate title="Add a new passkey" testId="new-passkey">
      <p className="adm-gate-lede">You signed in with a recovery code. Before anything else, add a new passkey on this device, then sign in with it.</p>
      <p className="adm-note" data-codes-left>
        {who.recoveryCodesLeft === 1 ? '1 recovery code is left.' : `${String(who.recoveryCodesLeft)} recovery codes are left.`}
        {who.recoveryCodesLeft <= 3 && ' Make new ones once you are in, under Passkeys and recovery codes.'}
      </p>
      {step === 'add' ? (
        <button
          type="button"
          className="ui-btn ui-btn--primary"
          disabled={busy}
          data-add-new-passkey
          onClick={() => {
            setBusy(true);
            setProblem(null);
            void addPasskey(passkeyName()).then((added) => {
              setBusy(false);
              if (!added.ok) { setProblem(added.message); return; }
              setStep('sign-in');
            });
          }}
        >{busy ? 'Adding your passkey…' : 'Add a passkey on this device'}</button>
      ) : (
        <>
          <p role="status">Passkey added. Now sign in with it.</p>
          <button
            type="button"
            className="ui-btn ui-btn--primary"
            disabled={busy}
            data-passkey-sign-in
            onClick={() => {
              setBusy(true);
              setProblem(null);
              void signInWithPasskey().then(async (result) => {
                setBusy(false);
                if (!result.ok) { setProblem(result.message); return; }
                await refreshAccount();
                onDone();
              });
            }}
          >{busy ? 'Waiting for your passkey…' : 'Sign in with your new passkey'}</button>
        </>
      )}
      {problem !== null && <div className="mt-3"><Problem text={problem} /></div>}
    </Gate>
  );
}
