import { useId, useRef, useState } from 'react';
import { updateAccount } from './account';
import { saveName } from './profileApi';
import { NAME_MAX, checkName } from './profileRules';

/**
 * "What should we call you?" (D-205): one short, skippable step for an
 * account with no name. An account made by an emailed code has none, so the
 * account button showed only the address's first letter. Asked after the
 * first sign-in in the sign-in sheet, and on the team page after accepting
 * an invitation; saved through the profile's own call (PATCH
 * /api/account/profile), where it can be changed any time.
 *
 * Only the form: the sheet's window title, or the team page's card heading,
 * asks the question.
 */
export function NameForm({ onDone, compact = false, autoFocus = false }: {
  /** Called with the saved name, or null when the person skipped. */
  readonly onDone: (name: string | null) => void;
  /** The sheet's sizes on a phone are larger; the card uses the site's. */
  readonly compact?: boolean;
  readonly autoFocus?: boolean;
}): React.JSX.Element {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = (): void => {
    const checked = checkName(name);
    if (!checked.ok) { setError(checked.message); field.current?.focus(); return; }
    setError(null);
    setBusy(true);
    void saveName(checked.name).then((result) => {
      setBusy(false);
      if (!result.ok) { setError(result.message); field.current?.focus(); return; }
      updateAccount({ name: result.data.name });
      onDone(result.data.name);
    }).catch(() => {
      setBusy(false);
      setError('Your name could not be saved. Try again, or skip and add it later in your profile.');
    });
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-2"
      data-name-step
      onSubmit={(event) => { event.preventDefault(); save(); }}
    >
      <label htmlFor={`${id}-name`} className="text-[12.5px] font-medium text-ink">Your name</label>
      <input
        ref={field}
        id={`${id}-name`}
        type="text"
        autoComplete="name"
        autoFocus={autoFocus}
        maxLength={NAME_MAX * 2}
        value={name}
        onChange={(event) => { setName(event.target.value); setError(null); }}
        aria-invalid={error !== null || undefined}
        aria-describedby={`${id}-hint${error !== null ? ` ${id}-error` : ''}`}
        className={`ui-field w-full px-3 ${compact ? 'min-h-10 text-[14px]' : 'min-h-11 text-[16px]'}`}
        data-name-step-field
      />
      <p id={`${id}-hint`} className="m-0 text-[12px] text-ink-muted">
        It shows on your account button and to people on your team. You can change it any time in your profile.
      </p>
      {error !== null && (
        <p id={`${id}-error`} role="alert" className="m-0 text-[13px]" style={{ color: 'var(--c-danger)' }} data-name-step-error>{error}</p>
      )}
      <button type="submit" disabled={busy} className={`ui-btn ui-btn--primary w-full ${compact ? 'min-h-10 text-[13.5px]' : 'min-h-11 text-[15px]'}`} data-name-step-save>
        {busy ? 'Saving…' : 'Save my name'}
      </button>
      <button type="button" disabled={busy} onClick={() => { onDone(null); }} className={`ui-btn ui-btn--quiet w-full ${compact ? 'min-h-10 text-[13.5px]' : 'min-h-11 text-[15px]'}`} data-name-step-skip>
        Skip for now
      </button>
    </form>
  );
}
