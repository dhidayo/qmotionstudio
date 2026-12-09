import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { refreshAccount } from '@/account/account';
import { signInWithPasskey } from '@/account/passkeys';
import { AdminDialog, Problem } from './ui';

/**
 * "Confirm it is you" for the admin console (D-189): a change needs a passkey
 * sign-in from the last 10 minutes, and only a passkey does, so this asks for
 * the passkey alone (no emailed code, no Google). A window with one button,
 * so the browser's passkey prompt follows a press, as Safari wants.
 */
let open: Promise<boolean> | null = null;

export function confirmWithPasskey(what: string): Promise<boolean> {
  open ??= new Promise<boolean>((resolve) => {
    const host = document.createElement('div');
    host.dataset['passkeyConfirmHost'] = '';
    document.body.appendChild(host);
    const root = createRoot(host);
    const done = (ok: boolean): void => {
      root.unmount();
      host.remove();
      open = null;
      resolve(ok);
    };
    root.render(<PasskeyConfirm what={what} onDone={done} />);
  });
  return open;
}

function PasskeyConfirm({ what, onDone }: { readonly what: string; readonly onDone: (ok: boolean) => void }): React.JSX.Element {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <AdminDialog
      title="Confirm it is you"
      description={<>To {what}, use your passkey again. Changes in the admin console need a passkey from the last 10 minutes.</>}
      onClose={() => { onDone(false); }}
      testId="passkey-confirm"
    >
      {problem !== null && <Problem text={problem} />}
      <div className="adm-actions justify-end mt-3">
        <button type="button" className="ui-btn ui-btn--secondary" onClick={() => { onDone(false); }}>Cancel</button>
        <button
          type="button"
          className="ui-btn ui-btn--primary"
          disabled={busy}
          data-confirm-passkey
          onClick={() => {
            setBusy(true);
            setProblem(null);
            void signInWithPasskey().then(async (result) => {
              setBusy(false);
              if (!result.ok) { setProblem(result.message); return; }
              await refreshAccount();
              onDone(true);
            });
          }}
        >{busy ? 'Waiting for your passkey…' : 'Use my passkey'}</button>
      </div>
    </AdminDialog>
  );
}
