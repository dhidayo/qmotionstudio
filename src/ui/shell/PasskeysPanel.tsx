import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { getAccountState, isDevAccount, type Account } from '@/account/account';
import {
  checkPasskeyName, newPasskeyName, passkeyCount, passkeyDetail, passkeyLabel, removalNote, type PasskeySummary,
} from '@/account/passkeyList';
import type { Outcome } from '@/account/api';
import { confirmItIsYou } from '@/account/signIn';

/** The account's passkeys from the server; the development stand-in has no session, so none. */
async function fetchPasskeys(): Promise<Outcome<PasskeySummary[]>> {
  if (isDevAccount()) return { ok: true, data: [] };
  const { listPasskeys } = await import('@/account/api');
  return listPasskeys();
}

/**
 * The account's passkeys in the account menu (D-192).
 *
 * The owner added a passkey, had the email to say so, and found nothing in
 * the menu to show it. Now the menu has a Passkeys row with how many, which
 * opens the list: each passkey's name, when it was added, and whether it is
 * synced or on one device only, with Rename and Remove. Adding one says so
 * in the menu itself, read out by a screen reader, and the list shows it at
 * once. Removing asks first; the server's own rules stand (an admin's last
 * passkey stays, server/app.ts), and its sentence is the one shown.
 *
 * `cancelRef` lets the menu's Escape close a rename or a removal question
 * first, before the whole menu.
 */
export function PasskeysPanel({ account, phone, row, cancelRef }: {
  readonly account: Account;
  readonly phone: boolean;
  /** The menu's own row classes, so Add a passkey looks like the rows beside it. */
  readonly row: string;
  readonly cancelRef: React.MutableRefObject<(() => boolean) | null>;
}): React.JSX.Element {
  const id = useId();
  const [passkeys, setPasskeys] = useState<PasskeySummary[] | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  /** Where focus goes once the list has drawn again: a selector inside the panel. */
  const focusNext = useRef<string | null>(null);

  /** Shows what the server said: the list, or why it could not be had. */
  const show = useCallback((result: Outcome<PasskeySummary[]>): PasskeySummary[] | null => {
    if (!result.ok) { setProblem(`We could not load your passkeys. ${result.message}`); return null; }
    setPasskeys(result.data);
    return result.data;
  }, []);

  const load = useCallback(async (): Promise<PasskeySummary[] | null> => show(await fetchPasskeys()), [show]);

  useEffect(() => {
    let alive = true;
    void fetchPasskeys().then((result) => { if (alive) show(result); });
    return () => { alive = false; };
  }, [show, account.id]);

  useEffect(() => {
    if (focusNext.current === null) return;
    const target = box.current?.querySelector<HTMLElement>(focusNext.current);
    focusNext.current = null;
    target?.focus();
  });

  const stopEditing = (passkeyId: string): void => {
    setEditing(null);
    setNameProblem(null);
    focusNext.current = `[data-passkey-row="${passkeyId}"] [data-passkey-rename]`;
  };

  const stopRemoving = (passkeyId: string): void => {
    setRemoving(null);
    focusNext.current = `[data-passkey-row="${passkeyId}"] [data-passkey-remove]`;
  };

  // Escape: a rename or a removal question closes first, the menu only after.
  useEffect(() => {
    cancelRef.current = () => {
      if (editing !== null) { stopEditing(editing); return true; }
      if (removing !== null) { stopRemoving(removing); return true; }
      return false;
    };
    return () => { cancelRef.current = null; };
  });

  const add = async (): Promise<void> => {
    setProblem(null);
    setSaid('');
    setBusy(true);
    const { addPasskey } = await import('@/account/passkeys');
    const name = newPasskeyName();
    let result = await addPasskey(name);
    // The server wants a recent sign-in for this: confirm it is you, then once more.
    if (!result.ok && (result.code === 'SESSION_NOT_FRESH' || result.code === 'PASSKEY_REQUIRED' || result.status === 403)) {
      setBusy(false);
      if (!await confirmItIsYou(account.email, 'add a passkey')) return;
      if (getAccountState().account?.id !== account.id) { setProblem('That passkey belongs to another account. Nothing was added.'); return; }
      setBusy(true);
      result = await addPasskey(name);
    }
    if (!result.ok) {
      setBusy(false);
      setProblem(result.message);
      return;
    }
    const list = await load();
    setBusy(false);
    setOpen(true);
    const count = list?.length ?? null;
    setSaid(`Passkey added. ${count === null ? '' : `You now have ${count === 1 ? '1 passkey' : `${String(count)} passkeys`}. `}Next time, sign in with it on this device.`);
  };

  const rename = async (passkey: PasskeySummary): Promise<void> => {
    const checked = checkPasskeyName(draft);
    if (!checked.ok) { setNameProblem(checked.message); return; }
    if (checked.name === passkey.name) { stopEditing(passkey.id); return; }
    setBusy(true);
    setProblem(null);
    const { renamePasskey } = await import('@/account/api');
    const result = await renamePasskey(passkey.id, checked.name);
    if (!result.ok) { setBusy(false); setNameProblem(result.message); return; }
    await load();
    setBusy(false);
    stopEditing(passkey.id);
    setSaid(`Renamed to “${checked.name}”.`);
  };

  const remove = async (passkey: PasskeySummary): Promise<void> => {
    setBusy(true);
    setProblem(null);
    setSaid('');
    const { removePasskey } = await import('@/account/api');
    const result = await removePasskey(passkey.id);
    setRemoving(null);
    if (!result.ok) {
      setBusy(false);
      // The server's own sentence: an admin's last passkey, say (LAST_PASSKEY).
      setProblem(result.message);
      focusNext.current = `[data-passkey-row="${passkey.id}"] [data-passkey-remove]`;
      return;
    }
    const list = await load();
    setBusy(false);
    focusNext.current = '[data-passkeys-toggle]';
    const left = list?.length ?? 0;
    setSaid(`“${passkeyLabel(passkey)}” removed. ${left === 0 ? 'You have no passkeys now: sign in with a code sent to your email.' : `You have ${left === 1 ? '1 passkey' : `${String(left)} passkeys`} left.`}`);
  };

  const small = `ui-btn min-h-11 min-w-11 ${phone ? 'text-[13.5px]' : ''}`;
  const count = passkeys?.length ?? null;

  return (
    <div ref={box} className="flex flex-col gap-1.5" data-passkeys-panel>
      <button
        ref={toggle}
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        data-passkeys-toggle
        onClick={() => { setOpen(!open); }}
        className="ui-menu-item flex min-h-11 w-full items-center justify-between gap-3 px-2 text-left hover:bg-sunk"
      >
        <span>Your passkeys</span>
        <span className="flex items-center gap-2">
          <span className="tabular font-semibold" data-passkey-count={count ?? ''}>{passkeyCount(count)}</span>
          <svg aria-hidden width={12} height={12} viewBox="0 0 12 12" className={open ? 'rotate-180' : ''}>
            <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </button>

      <div id={`${id}-list`} hidden={!open}>
        {passkeys !== null && passkeys.length === 0 && (
          <p className="m-0 rounded-md bg-sunk px-2.5 py-2 text-[12px] text-ink-muted" data-no-passkeys>
            No passkeys yet. Add one to sign in with this device, with no code to wait for.
          </p>
        )}
        {passkeys !== null && passkeys.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Your passkeys" data-passkey-list>
            {passkeys.map((passkey) => (
              <li key={passkey.id} data-passkey-row={passkey.id} className="flex flex-col gap-1.5 rounded-md bg-sunk px-2.5 py-2">
                {editing === passkey.id ? (
                  <form
                    className="flex flex-col gap-1.5"
                    onSubmit={(event) => { event.preventDefault(); void rename(passkey); }}
                  >
                    <label htmlFor={`${id}-name-${passkey.id}`} className="text-[12px] text-ink-muted">Name for this passkey</label>
                    <input
                      id={`${id}-name-${passkey.id}`}
                      className={`ui-field min-h-11 w-full px-2 ${phone ? 'text-[16px]' : 'text-[13px]'}`}
                      value={draft}
                      maxLength={80}
                      autoComplete="off"
                      aria-invalid={nameProblem !== null}
                      aria-describedby={nameProblem === null ? undefined : `${id}-name-problem`}
                      onChange={(event) => { setDraft(event.target.value); setNameProblem(null); }}
                      data-passkey-name-field
                    />
                    {nameProblem !== null && (
                      <p id={`${id}-name-problem`} role="alert" className="m-0 text-[12px]" style={{ color: 'var(--c-danger)' }}>{nameProblem}</p>
                    )}
                    <div className="flex gap-2">
                      <button type="submit" disabled={busy} className={`${small} ui-btn--primary flex-1`} data-passkey-save>Save name</button>
                      <button type="button" onClick={() => { stopEditing(passkey.id); }} className={`${small} ui-btn--secondary flex-1`}>Cancel</button>
                    </div>
                  </form>
                ) : removing === passkey.id ? (
                  <div role="group" aria-label={`Remove ${passkeyLabel(passkey)}`} className="flex flex-col gap-1.5">
                    <p className="m-0 text-[13px]">
                      Remove “<span className="break-words font-semibold">{passkeyLabel(passkey)}</span>”? {removalNote(passkeys.length, account.role === 'admin')}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => { void remove(passkey); }}
                        className={`${small} ui-btn--danger flex-1`}
                        data-passkey-remove-confirm
                      >Remove passkey</button>
                      <button type="button" onClick={() => { stopRemoving(passkey.id); }} className={`${small} ui-btn--secondary flex-1`} data-passkey-keep>Keep it</button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0">
                      <p className="m-0 break-words font-semibold" data-passkey-name>{passkeyLabel(passkey)}</p>
                      <p className="m-0 text-[12px] text-ink-muted">{passkeyDetail(passkey)}</p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setRemoving(null);
                          setEditing(passkey.id);
                          setDraft(passkey.name ?? '');
                          setNameProblem(null);
                          focusNext.current = '[data-passkey-name-field]';
                        }}
                        className={`${small} ui-btn--secondary flex-1`}
                        data-passkey-rename
                      >Rename<span className="sr-only"> {passkeyLabel(passkey)}</span></button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setEditing(null);
                          setRemoving(passkey.id);
                          focusNext.current = `[data-passkey-row="${passkey.id}"] [data-passkey-keep]`;
                        }}
                        className={`${small} ui-btn--danger flex-1`}
                        data-passkey-remove
                      >Remove<span className="sr-only"> {passkeyLabel(passkey)}</span></button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <button type="button" data-add-passkey disabled={busy} onClick={() => { void add(); }} className={row}>
        {busy ? 'Working…' : 'Add a passkey'}
        <span className="ml-auto text-[12px] text-ink-faint">Sign in with this device</span>
      </button>

      {/* Always in the page, so a screen reader hears what changes in it (WCAG 4.1.3). */}
      <p role="status" aria-live="polite" className={said === '' ? 'sr-only' : 'm-0 rounded-md bg-sunk px-2.5 py-2 text-[12.5px]'} data-passkey-status>{said}</p>
      {problem !== null && (
        <p role="alert" data-passkey-problem className="m-0 rounded-md px-2 py-1.5 text-[12.5px]" style={{ color: 'var(--c-danger)' }}>{problem}</p>
      )}
    </div>
  );
}
