import { useCallback, useEffect, useId, useState } from 'react';
import type { PasskeyRow } from '../../../server/adminSecurity';
import { call } from '@/account/api';
import { addPasskey } from '@/account/passkeys';
import { adminChange, adminGet } from '../api';
import { formatDay, formatDayTime } from '../format';
import { passkeyName } from '../PasskeyGate';
import { AdminDialog, Loading, PageTitle, Problem, Status, type Tone } from '../ui';
import { BRAND } from '@/brand';

type Security = {
  readonly passkeys: PasskeyRow[];
  readonly passkeysWanted: number;
  readonly recoveryCodesLeft: number;
  readonly recoveryCodesCreatedAt: number | null;
};

type Said = { readonly text: string; readonly tone: Tone } | null;

/**
 * The admin's own way in (D-189, the owner's addition): their passkeys, at
 * least two on different devices, and ten one-time recovery codes for when
 * the passkeys are lost. New codes are shown once, here, and never again.
 */
export function SecuritySection({ onChanged }: { readonly onChanged: () => void }): React.JSX.Element {
  const [data, setData] = useState<Security | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<Said>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<PasskeyRow | null>(null);
  const [confirmCodes, setConfirmCodes] = useState(false);

  const load = useCallback(async () => {
    const result = await adminGet<Security>('/security');
    if (result.ok) { setData(result.data); setProblem(null); } else setProblem(result.message);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const changed = async (text: string): Promise<void> => {
    setSaid({ text, tone: 'good' });
    await load();
    onChanged();
  };

  if (codes !== null) return <CodesShownOnce codes={codes} onDone={() => { setCodes(null); void changed('New recovery codes made. The old ones no longer work.'); }} />;

  return (
    <>
      <PageTitle lede="The console needs a passkey. Keep at least two, on different devices, and a set of recovery codes somewhere safe.">Passkeys and recovery codes</PageTitle>
      <Status text={said?.text ?? null} tone={said?.tone} testId="security" />
      {problem !== null && <Problem text={problem} />}
      {data === null && problem === null && <Loading />}
      {data !== null && (
        <div className="adm-grid mt-2">
          <section className="adm-panel" aria-labelledby="adm-passkeys" data-passkeys-panel>
            <h2 id="adm-passkeys" className="adm-h2">Your passkeys</h2>
            <p className="adm-note" data-passkey-count>
              {data.passkeys.length === 1 ? 'You have 1 passkey.' : `You have ${String(data.passkeys.length)} passkeys.`}
              {data.passkeys.length < data.passkeysWanted && ` Add ${data.passkeys.length === 0 ? 'two' : 'another'}, on a second device: your phone and your laptop, say.`}
            </p>
            <ul className="adm-list" aria-label="Passkeys">
              {data.passkeys.map((p) => (
                <li key={p.id} data-passkey-row>
                  <div>
                    <strong>{p.name ?? 'Passkey'}</strong>
                    <div className="text-ink-muted">Added {formatDay(p.createdAt, 'on an unknown day')}</div>
                  </div>
                  <button
                    type="button"
                    className="ui-btn ui-btn--quiet"
                    disabled={data.passkeys.length <= 1}
                    aria-describedby={data.passkeys.length <= 1 ? 'adm-last-passkey' : undefined}
                    onClick={() => { setRemoving(p); }}
                  >Remove<span className="sr-only"> {p.name ?? 'passkey'}</span></button>
                </li>
              ))}
            </ul>
            {data.passkeys.length <= 1 && <p id="adm-last-passkey" className="adm-note">Your last passkey cannot be removed: the console needs one.</p>}
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              disabled={busy}
              data-add-passkey
              onClick={() => {
                setBusy(true);
                setSaid(null);
                void addPasskey(passkeyName()).then(async (result) => {
                  setBusy(false);
                  if (!result.ok) { setSaid({ text: result.message, tone: 'bad' }); return; }
                  await changed('Passkey added. We have emailed you to say so.');
                });
              }}
            >{busy ? 'Adding your passkey…' : 'Add a passkey on this device'}</button>
          </section>

          <section className="adm-panel" aria-labelledby="adm-codes" data-recovery-panel>
            <h2 id="adm-codes" className="adm-h2">Recovery codes</h2>
            <p className="adm-note">
              If you lose every passkey, sign in with an emailed code and then one of these: each works once, and you then add a new passkey.
            </p>
            <p data-codes-left>
              {data.recoveryCodesCreatedAt === null
                ? 'You have no recovery codes yet.'
                : `${String(data.recoveryCodesLeft)} of 10 left, made ${formatDayTime(data.recoveryCodesCreatedAt)}.`}
            </p>
            <button type="button" className="ui-btn ui-btn--secondary" data-make-codes onClick={() => { setConfirmCodes(true); }}>
              {data.recoveryCodesCreatedAt === null ? 'Make recovery codes' : 'Make new recovery codes…'}
            </button>
          </section>
        </div>
      )}

      {removing !== null && (
        <AdminDialog
          title="Remove this passkey?"
          description={<>“{removing.name ?? 'Passkey'}” will no longer sign you in. We will email you to say so.</>}
          onClose={() => { setRemoving(null); }}
          testId="remove-passkey"
        >
          <div className="adm-actions justify-end">
            <button type="button" className="ui-btn ui-btn--secondary" onClick={() => { setRemoving(null); }}>Cancel</button>
            <button
              type="button"
              className="ui-btn ui-btn--danger"
              onClick={() => {
                const target = removing;
                setRemoving(null);
                void call('/passkey/delete-passkey', { body: { id: target.id } }).then(async (result) => {
                  if (!result.ok) { setSaid({ text: result.message, tone: 'bad' }); return; }
                  await changed('Passkey removed. We have emailed you to say so.');
                });
              }}
            >Remove passkey</button>
          </div>
        </AdminDialog>
      )}

      {confirmCodes && (
        <AdminDialog
          title={data?.recoveryCodesCreatedAt === null ? 'Make recovery codes?' : 'Make new recovery codes?'}
          description={data?.recoveryCodesCreatedAt === null
            ? 'Ten codes, shown once. Keep them somewhere safe, away from your devices.'
            : 'Ten new codes, shown once. Every old code stops working at once.'}
          onClose={() => { setConfirmCodes(false); }}
          testId="make-codes"
        >
          <div className="adm-actions justify-end">
            <button type="button" className="ui-btn ui-btn--secondary" onClick={() => { setConfirmCodes(false); }}>Cancel</button>
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              onClick={() => {
                setConfirmCodes(false);
                void adminChange<{ codes: string[] }>('/recovery-codes', {}, 'make new recovery codes').then((result) => {
                  if (!result.ok) { setSaid({ text: result.message, tone: 'bad' }); return; }
                  setCodes(result.data.codes);
                });
              }}
            >Make codes</button>
          </div>
        </AdminDialog>
      )}
    </>
  );
}

/** The codes, this once: to download, copy or write down. */
function CodesShownOnce({ codes, onDone }: { readonly codes: readonly string[]; readonly onDone: () => void }): React.JSX.Element {
  const id = useId();
  const [copied, setCopied] = useState(false);
  const text = [
    `${BRAND.name} admin recovery codes`,
    `Made ${new Date().toISOString().slice(0, 10)}. Each works once. Keep them safe, away from your devices.`,
    '',
    ...codes,
    '',
  ].join('\n');
  const href = `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`;
  return (
    <>
      <PageTitle lede="Shown this once. Save them now: you will not see them again.">Your new recovery codes</PageTitle>
      <section className="adm-panel" aria-labelledby={`${id}-h`} data-codes-shown>
        <h2 id={`${id}-h`} className="sr-only">Codes</h2>
        <ol className="adm-codes" data-recovery-codes>
          {codes.map((c) => <li key={c} className="adm-mono">{c}</li>)}
        </ol>
        <div className="adm-actions mt-4">
          <a href={href} download="q-motion-studio-admin-recovery-codes.txt" className="ui-btn ui-btn--secondary" data-download-codes>Download as a text file</a>
          <button
            type="button"
            className="ui-btn ui-btn--secondary"
            onClick={() => { void navigator.clipboard.writeText(codes.join('\n')).then(() => { setCopied(true); }, () => { setCopied(false); }); }}
          >Copy</button>
          <button type="button" className="ui-btn ui-btn--primary" onClick={onDone} data-codes-saved>I have saved them</button>
        </div>
        <p className="adm-note mt-3" role="status">{copied ? 'Copied.' : ''}</p>
        <p className="adm-note">Each code works once, and only after signing in with an emailed code. Making new codes ends these.</p>
      </section>
    </>
  );
}
