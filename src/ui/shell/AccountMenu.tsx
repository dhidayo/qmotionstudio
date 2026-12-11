import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useEditor } from '@/state/store';
import { applyThemeChoice, readThemeChoice, type ThemeChoice } from '@/entry/theme';
import { forgetAccount, getAccountState, isDevAccount, onTrial, refreshAccount, useAccount, type Account } from '@/account/account';
import { getTrialStatus, subscribeTrialStatus } from '@/plans/trialNotice';
import { confirmItIsYou, requestSignIn } from '@/account/signIn';
import { effectivePlan } from '@/entitlements/plan';
import { TIER_SWITCHABLE } from '@/entitlements';
import { TierSwitch } from './TierSwitch';
import { ConfirmDialog } from './ConfirmDialog';
import { useOverlays } from './overlays';
import { readInputCaps } from './platform';
import { saveAndLeave } from './reload';
import { useDialogFocus } from './useDialogFocus';
import { LegalRows, SignInNotice } from './LegalLinks';
import { PasskeysPanel } from './PasskeysPanel';
import { setPreviewsPaused, usePreviewsPaused } from '@/ui/library/previewMotion';
import { cloudApi } from '@/cloud/api';
import { forgetAccountMarks } from '@/cloud/meta';
import type { CloudUsage } from '@/cloud/rules';
import { useCloudAccount } from '@/cloud/sync';
import { teamApi } from '@/cloud/teamApi';
import { designLink, type MentionSummary } from '@/cloud/teamDesigns';

/**
 * The account: a circle at the end of the top bar, and its menu (D-175, D-187).
 *
 * The owner: "the profile picture circle and when you click, I have your
 * accounts and subscription, preference, and sign out." With real accounts
 * (D-187) it shows the account's email and plan, the storage this device
 * holds, and what can be done with the account: its passkeys (listed,
 * renamed, removed, added: D-192), sign out, sign out of every device,
 * delete it. An admin also has the admin console here (D-192). Deleting needs a fresh code or a
 * passkey, and says plainly that projects on this device stay. The theme and
 * help are here either way; the Free/Pro switch only in development builds.
 *
 * A small window, not a list of commands: it holds a switch and a choice of
 * three, so it is a dialog with its own focus (D-169), closed by Escape, by
 * a press outside, or by the circle again. On a phone it is the same window
 * from the phone's top bar, the width of the screen.
 *
 * Signed out (D-177: "users do not need to login before they do anything on
 * the app"), it says so, "Not signed in", and offers Sign in; the plan, the
 * theme and help are the same either way. Signing in here keeps the person in
 * the studio, where they are.
 */
export function AccountButton({ phone = false }: { phone?: boolean }): React.JSX.Element {
  /** Where the window opens: under the circle, wherever the bar puts it. Null while closed. */
  const [top, setTop] = useState<number | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const open = top !== null;
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label="Account"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Your account, plan and preferences"
        data-account-button
        onClick={(event) => { setTop(open ? null : event.currentTarget.getBoundingClientRect().bottom + 6); }}
        // 44px to the finger on a phone (D-169); the circle itself stays small.
        className={`grid shrink-0 place-items-center rounded-full ${phone ? 'size-11' : 'size-9'}`}
      >
        <span className={CIRCLE + ' size-8'}>
          <Avatar />
        </span>
      </button>
      {top !== null && <AccountWindow anchor={button} top={top} phone={phone} onClose={() => { setTop(null); }} />}
    </>
  );
}

/** The circle: the account's initial when signed in, a neutral person when not. */
const CIRCLE = 'grid place-items-center rounded-full border border-edge-strong bg-sunk text-ink';

function Avatar(): React.JSX.Element {
  const account = useAccount().account;
  const initial = account?.email.trim().charAt(0).toUpperCase() ?? '';
  return initial === '' ? <PersonGlyph /> : <span aria-hidden className="text-[13px] font-semibold">{initial}</span>;
}

function PersonGlyph(): React.JSX.Element {
  return (
    <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round">
      <circle cx="12" cy="8.5" r="3.6" />
      <path d="M4.8 20c1.2-3.6 4-5.4 7.2-5.4s6 1.8 7.2 5.4" />
    </svg>
  );
}

/** "12.4 MB", for the storage this device holds. */
function bytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function useStorageUsed(): string | null {
  const [used, setUsed] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!('storage' in navigator) || typeof navigator.storage.estimate !== 'function') return undefined;
    navigator.storage.estimate()
      .then((estimate) => { if (alive && typeof estimate.usage === 'number') setUsed(bytes(estimate.usage)); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return used;
}

/** "1 GB", for a plan's allowance (decimal, as plans are sold). */
function allowance(n: number): string {
  const gb = n / 1_000_000_000;
  return gb >= 1 ? `${String(Math.round(gb * 10) / 10)} GB` : `${String(Math.round(n / 1_000_000))} MB`;
}

/** What the account stores online and its plan's allowance (D-195), asked each time the window opens. */
function useCloudUsage(account: string | null): CloudUsage | null | 'unavailable' {
  const [usage, setUsage] = useState<CloudUsage | null | 'unavailable'>(null);
  useEffect(() => {
    if (account === null) return undefined;
    let alive = true;
    void cloudApi.usage().then((result) => { if (alive) setUsage(result.ok ? result.data : 'unavailable'); });
    return () => { alive = false; };
  }, [account]);
  return account === null ? null : usage;
}

const THEMES: readonly { readonly id: ThemeChoice; readonly label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
];

const PLAN_NAMES = { free: 'Free', pro: 'Pro', team: 'Team' } as const;

function planLine(account: Account): string {
  // A Free account on its 7-day trial has Pro until the trial ends (D-188, D-189).
  const trial = getTrialStatus();
  if (onTrial() && trial !== null && trial.state === 'active') {
    const day = new Date(trial.endsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
    return `Pro trial, until ${day}`;
  }
  const plan = effectivePlan(account.plan, account.planEndsAt, Date.now());
  const name = plan === 'team' && account.planSeats !== null ? `Team of ${String(account.planSeats)}` : PLAN_NAMES[plan];
  if (plan === 'free' || account.planEndsAt === null) return name;
  const ends = new Date(account.planEndsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  return `${name}, until ${ends}`;
}

type Confirming = null | 'sign-out' | 'everywhere' | 'delete';

function AccountWindow({ anchor, top, phone, onClose }: {
  anchor: React.RefObject<HTMLButtonElement>;
  top: number;
  phone: boolean;
  onClose: () => void;
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeChoice>(readThemeChoice);
  const used = useStorageUsed();
  const state = useAccount();
  const account = state.account;
  const cloud = useCloudUsage(useCloudAccount());
  // The plan line follows the trial too.
  useSyncExternalStore(subscribeTrialStatus, getTrialStatus, getTrialStatus);
  const keyboard = readInputCaps().keyboard;
  const previewsPaused = usePreviewsPaused();

  /** A rename or a removal question in the passkeys closes on Escape before the menu does. */
  const cancelInner = useRef<(() => boolean) | null>(null);
  useDialogFocus(box, { onEscape: () => { if (cancelInner.current?.() !== true) onClose(); }, active: confirming !== 'delete' });

  // A press anywhere else closes it, and goes on to do what it was for; the sign-in sheet over it counts as part of it.
  useEffect(() => {
    const away = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target && (box.current?.contains(target) || anchor.current?.contains(target))) return;
      if (target instanceof Element && target.closest('[data-sign-in-host]')) return;
      onClose();
    };
    document.addEventListener('pointerdown', away, true);
    return () => { document.removeEventListener('pointerdown', away, true); };
  }, [anchor, onClose]);

  const choose = (choice: ThemeChoice): void => {
    setTheme(choice);
    if (choice === 'system') {
      useEditor.setState({ theme: applyThemeChoice('system') });
    } else {
      useEditor.getState().setTheme(choice);
    }
  };

  /** Saved first, as a reload is (D-171); the projects stay on this device. */
  const leave = (url: string): void => { saveAndLeave(useEditor.getState().project, url); };

  const enter = (): void => {
    void requestSignIn({ leave }).then((signedIn) => {
      if (!signedIn) return;
      // The button pressed is gone; focus stays in the window, on what took its place.
      requestAnimationFrame(() => { box.current?.querySelector<HTMLElement>('[data-add-passkey]')?.focus(); });
    });
  };

  /** Sign out, or out of every device: the server ends the session(s), then the landing page. */
  const end = async (everywhere: boolean): Promise<void> => {
    setProblem(null);
    if (isDevAccount()) { forgetAccount(); leave('/'); return; }
    setBusy(true);
    const api = await import('@/account/api');
    const result = await (everywhere ? api.signOutEverywhere() : api.signOut());
    setBusy(false);
    // Already ended on the server (another device signed out everywhere) is still signed out.
    if (!result.ok && result.status !== 401) { setProblem(result.message); return; }
    forgetAccount();
    leave('/');
  };

  const deleteAccount = async (): Promise<void> => {
    if (account === null) return;
    setConfirming(null);
    setProblem(null);
    if (!await confirmItIsYou(account.email, 'delete your account')) return;
    // A passkey of another account would have signed that one in: delete nothing.
    if (getAccountState().account?.id !== account.id) {
      setProblem('That passkey belongs to another account, which is now signed in. Nothing was deleted.');
      return;
    }
    setBusy(true);
    const { deleteAccount: remove } = await import('@/account/api');
    const result = await remove();
    setBusy(false);
    if (!result.ok) { setProblem(result.message); void refreshAccount(); return; }
    // What this device remembered about the account's online copies, which are gone with it (D-195).
    await forgetAccountMarks(account.id).catch(() => undefined);
    forgetAccount();
    leave('/');
  };

  const row = 'ui-menu-item flex min-h-11 w-full items-center px-2 text-left hover:bg-sunk disabled:opacity-50';

  return (
    <div
      ref={box}
      role="dialog"
      aria-label="Account"
      data-account-menu
      /*
       * The shared window header (D-179): the Archivo title and its one line,
       * the window's shadow from the tokens; it fades in under the circle
       * (index.css).
       */
      className={`glass ui-menu ui-menu--window fixed z-50 flex flex-col overflow-y-auto p-2 ${phone ? 'inset-x-2 text-[14px]' : 'right-3 w-[320px] text-[13px]'}`}
      style={{ top, maxHeight: `calc(100dvh - ${top + 12}px - env(safe-area-inset-bottom, 0px))` }}
    >
      <div className="flex items-center gap-3 px-2 pb-3 pt-2">
        <span className={CIRCLE + ' size-10'}><Avatar /></span>
        <div className="min-w-0">
          <p className="ui-dialog-title m-0 truncate" data-account-state={account ? 'signed-in' : 'signed-out'}>
            {account ? account.email : 'Not signed in'}
          </p>
          <p className="ui-dialog-note m-0">
            {account === null
              ? 'Everything works signed out. Exports with Pro features ask you to sign in.'
              : account.role === 'admin' ? 'Signed in, admin' : 'Signed in'}
          </p>
        </div>
      </div>

      {/*
        * The admin console (D-189), for an admin (D-192): the role is the
        * server's, from the session, and the console and every admin call
        * check again (server/admin.ts). It asks for a passkey there when
        * this sign-in did not use one, and can add the first one itself.
        */}
      {account !== null && account.role === 'admin' && (
        <Section title="Admin">
          <a
            href="/admin"
            data-admin-console-link
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              leave('/admin');
            }}
            className="ui-menu-item flex min-h-11 w-full items-center gap-3 px-2 py-1.5 text-left text-ink no-underline hover:bg-sunk"
          >
            <span className="flex min-w-0 flex-col">
              <span className="font-semibold">Admin console</span>
              <span className="text-[12px] text-ink-muted">Orders, users, team seats and security. Asks for your passkey.</span>
            </span>
            <svg aria-hidden width={12} height={12} viewBox="0 0 12 12" className="ml-auto shrink-0">
              <path d="M4.5 2.5 8 6 4.5 9.5" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
        </Section>
      )}

      {/*
        * Your team (D-201), for a team's owner and its members: their plan
        * is Team, whether in force or ended. The team page shows the
        * people, the roles and, for a member, Leave with what they go back to.
        */}
      {account !== null && account.plan === 'team' && (
        <Section title="Team">
          <a
            href="/team"
            data-team-link
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              leave('/team');
            }}
            className="ui-menu-item flex min-h-11 w-full items-center gap-3 px-2 py-1.5 text-left text-ink no-underline hover:bg-sunk"
          >
            <span className="flex min-w-0 flex-col">
              <span className="font-semibold">Your team</span>
              <span className="text-[12px] text-ink-muted">People, roles, seats and the team’s shared designs. Members can leave the team here.</span>
            </span>
            <svg aria-hidden width={12} height={12} viewBox="0 0 12 12" className="ml-auto shrink-0">
              <path d="M4.5 2.5 8 6 4.5 9.5" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
          {/* Mentions in comments on team designs (D-202). */}
          <Mentions leave={leave} />
        </Section>
      )}

      <Section title="Your account and plan">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <span>Plan</span>
          <span className="font-semibold" data-plan>{account ? planLine(account) : 'Free'}</span>
        </div>
        {TIER_SWITCHABLE && (
          <>
            <div className="flex min-h-11 items-center justify-between gap-3">
              <span>Developer switch</span>
              <TierSwitch size="large" tall={phone} />
            </div>
            <p className="m-0 text-[12px] text-ink-muted">Development builds only: try the app with Free or Pro limits, whatever the plan.</p>
          </>
        )}
        {cloud !== null && (
          <div data-cloud-usage className="flex flex-col gap-1.5 py-1">
            <div className="flex min-h-9 items-center justify-between gap-3">
              <span id="cloud-usage-label">Stored in your account</span>
              <span className="tabular text-ink-muted" data-cloud-used>
                {cloud === 'unavailable' ? 'Not available' : `${bytes(cloud.usedBytes)} of ${allowance(cloud.limitBytes)}`}
              </span>
            </div>
            {cloud !== 'unavailable' && (
              <div
                role="meter"
                aria-labelledby="cloud-usage-label"
                aria-valuemin={0}
                aria-valuemax={cloud.limitBytes}
                aria-valuenow={Math.min(cloud.usedBytes, cloud.limitBytes)}
                aria-valuetext={`${bytes(cloud.usedBytes)} of ${allowance(cloud.limitBytes)}`}
                className="h-1.5 overflow-hidden rounded-full bg-sunk"
                style={{ outline: '1px solid var(--c-edge)' }}
              >
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${String(Math.min(100, Math.max(cloud.usedBytes > 0 ? 1 : 0, (cloud.usedBytes / cloud.limitBytes) * 100)))}%`,
                    background: cloud.canUpload ? 'var(--c-ink)' : 'var(--c-danger)',
                  }}
                />
              </div>
            )}
            {cloud !== 'unavailable' && !cloud.canUpload && (
              <p className="m-0 text-[12px]" style={{ color: 'var(--c-danger)' }}>Full. New photos stay on this device until there is room.</p>
            )}
          </div>
        )}
        <div className="flex min-h-9 items-center justify-between gap-3">
          <span>Stored on this device</span>
          <span className="tabular text-ink-muted" data-storage-used>{used ?? '…'}</span>
        </div>
        <p className="m-0 rounded-md bg-sunk px-2.5 py-2 text-[12px] text-ink-muted">
          {cloud === null
            ? 'Your projects are kept in this browser, on this device, signed in or not.'
            : `Your projects are kept on this device and saved to your account, so they open on your other devices. The newest ${cloud === 'unavailable' ? 'few' : String(cloud.versionsKept)} versions of each are kept.`}
        </p>
      </Section>

      {account !== null && (
        <Section title="Passkeys">
          <PasskeysPanel account={account} phone={phone} row={row} cancelRef={cancelInner} />
        </Section>
      )}

      <Section title="Preferences">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <span id="account-theme">Theme</span>
          <div className="ui-seg" role="group" aria-labelledby="account-theme">
            {THEMES.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={theme === option.id}
                onClick={() => { choose(option.id); }}
                className={`ui-seg-opt px-2.5 ${phone ? 'min-h-11 text-[14px]' : 'min-h-7 text-[12px]'}`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        {/* Design previews that play by themselves can be paused (WCAG 2.2.2, D-194). */}
        <Toggle
          checked={previewsPaused}
          onChange={setPreviewsPaused}
          label="Pause moving previews"
          phone={phone}
        />
        <p className="m-0 text-[12px] text-ink-muted">
          Motion follows your device: with Reduce motion on, the studio&apos;s own panels and previews stop moving. Your
          designs still play.
        </p>
      </Section>

      <Section title="Help">
        <button
          type="button"
          onClick={() => { onClose(); useOverlays.getState().setShortcutsOpen(true); }}
          className="ui-menu-item flex min-h-11 w-full items-center justify-between px-2 text-left hover:bg-sunk"
        >
          <span>Help and shortcuts</span>
          <span className="text-[12px] text-ink-faint">{keyboard ? '?' : 'Gestures'}</span>
        </button>
        {/* The legal pages and the accessibility statement, each in a new tab (D-194). */}
        <LegalRows phone={phone} />
      </Section>

      <div className="mt-1 flex flex-col border-t border-edge px-1 pt-2">
        {problem !== null && (
          <p role="alert" data-account-problem className="m-0 mb-1 rounded-md px-2 py-1.5 text-[12.5px]" style={{ color: 'var(--c-danger)' }}>{problem}</p>
        )}
        {account === null ? (
          <>
          <button type="button" data-account-sign-in onClick={enter} className={row}>
            Sign in
            <span className="ml-auto text-[12px] text-ink-faint">Google, email or passkey</span>
          </button>
          {/* The same notice as every sign-in (D-194, docs/legal/form-consents.md). */}
          <SignInNotice className="m-0 px-2 pb-1 text-[12px] text-ink-muted" />
          </>
        ) : confirming === 'sign-out' || confirming === 'everywhere' ? (
          <div role="group" aria-label={confirming === 'sign-out' ? 'Sign out' : 'Sign out of every device'} className="flex flex-col gap-2 p-1">
            <p className="m-0 text-[13px]">
              {confirming === 'sign-out'
                ? 'Sign out? Your designs stay on this device.'
                : 'Sign out on every device, this one too? Your designs stay on each device.'}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                data-sign-out-confirm={confirming}
                disabled={busy}
                onClick={() => { void end(confirming === 'everywhere'); }}
                className={`ui-btn ui-btn--danger flex-1 ${phone ? 'min-h-11' : ''}`}
              >
                {confirming === 'sign-out' ? 'Sign out' : 'Sign out everywhere'}
              </button>
              <button type="button" onClick={() => { setConfirming(null); }} className={`ui-btn ui-btn--secondary flex-1 ${phone ? 'min-h-11' : ''}`}>Cancel</button>
            </div>
          </div>
        ) : (
          <>
            <button type="button" data-sign-out disabled={busy} onClick={() => { setConfirming('sign-out'); }} className={row}>
              Sign out
            </button>
            <button type="button" data-sign-out-everywhere disabled={busy} onClick={() => { setConfirming('everywhere'); }} className={row}>
              Sign out of every device
            </button>
            <button
              type="button"
              data-delete-account
              disabled={busy}
              onClick={() => { setConfirming('delete'); }}
              className={row}
              style={{ color: 'var(--c-danger)' }}
            >
              Delete my account
            </button>
          </>
        )}
      </div>

      {confirming === 'delete' && account !== null && (
        <ConfirmDialog
          title="Delete your account?"
          testId="delete-account"
          onCancel={() => { setConfirming(null); }}
          choices={[
            { label: 'Keep my account', onSelect: () => { setConfirming(null); } },
            { label: 'Delete my account', onSelect: () => { void deleteAccount(); }, danger: true },
          ]}
        >
          <p>
            This deletes the account <strong className="text-ink">{account.email}</strong> for good: how you sign in, your
            passkeys, your plan, and the projects, photos, videos and versions saved to your account. It cannot be undone.
          </p>
          <p>Projects on this device stay on this device. You can keep working on them signed out.</p>
          <p>We delete your account details within 30 days. Order records are kept for 6 years because tax law requires it.</p>
          <p>Next, confirm it is you with a code or your passkey.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/**
 * "Mentions" (D-202): the unread count, and when opened the latest
 * mentions, each a link that opens the studio on that design and comment.
 * Reading the thread there marks it read.
 */
function Mentions({ leave }: { leave: (url: string) => void }): React.JSX.Element | null {
  const account = useCloudAccount();
  const [answer, setAnswer] = useState<{ mentions: MentionSummary[]; unread: number } | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (account === null) return undefined;
    const life = { alive: true };
    void teamApi.mentions().then((result) => { if (life.alive && result.ok) setAnswer(result.data); });
    return () => { life.alive = false; };
  }, [account]);
  if (account === null || answer === null) return null;
  const listId = 'account-mentions';
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => { setOpen(!open); }}
        data-mentions-button
        className="ui-menu-item flex min-h-11 w-full items-center gap-3 px-2 py-1.5 text-left text-ink hover:bg-sunk"
      >
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">Mentions</span>
          <span className="text-[12px] text-ink-muted">Where people on your team mentioned you in comments.</span>
        </span>
        <span
          className="tabular ml-auto grid min-w-[22px] shrink-0 place-items-center rounded-full px-1.5 text-[12px] font-semibold leading-[22px]"
          style={answer.unread > 0 ? { background: 'var(--chip-on-bg)', color: 'var(--chip-on-ink)' } : { color: 'var(--c-ink-muted)' }}
          data-mentions-unread={answer.unread}
          aria-hidden
        >
          {answer.unread}
        </span>
        <span className="sr-only">{answer.unread === 0 ? 'None unread' : `${String(answer.unread)} unread`}</span>
      </button>
      {open && (
        <div id={listId} data-mentions-list className="px-2 pb-2">
          {answer.mentions.length === 0
            ? <p className="m-0 py-2 text-[12px] text-ink-muted">No mentions yet.</p>
            : (
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {answer.mentions.map((m) => {
                  const href = designLink(location.origin, m.ownerId, m.projectId, m.commentId);
                  return (
                    <li key={m.commentId}>
                      <a
                        href={href}
                        data-mention-link={m.commentId}
                        onClick={(event) => {
                          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                          event.preventDefault();
                          leave(href);
                        }}
                        className="flex min-h-11 flex-col gap-0.5 rounded-md px-2 py-1.5 text-ink no-underline hover:bg-sunk"
                      >
                        <span className="text-[12.5px]">
                          {!m.read && <span className="sr-only">Unread: </span>}
                          <span className={m.read ? '' : 'font-semibold'}>{m.authorName}</span> on “{m.designName}”
                        </span>
                        <span className="text-[12px] text-ink-muted [overflow-wrap:anywhere]">{m.excerpt}</span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
        </div>
      )}
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section className="flex flex-col gap-1.5 border-t border-edge px-2 py-2.5" aria-label={title}>
      <h2 className="ui-overline m-0 text-ink-muted">{title}</h2>
      {children}
    </section>
  );
}

/** A switch row in the menu: the words are its name, and its state is read as on or off. */
function Toggle({ checked, onChange, label, phone }: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  phone: boolean;
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-pause-previews-setting
      onClick={() => { onChange(!checked); }}
      className={`ui-menu-item flex w-full items-center justify-between gap-3 px-0 text-left ${phone ? 'min-h-11' : 'min-h-9'}`}
    >
      <span>{label}</span>
      <span aria-hidden className={`relative h-5 w-9 shrink-0 rounded-full border ${checked ? 'border-ink bg-ink' : 'border-edge-strong bg-sunk'}`}>
        <span className={`absolute top-0.5 size-3.5 rounded-full ${checked ? 'left-[18px] bg-panel' : 'left-0.5 bg-ink-muted'}`} />
      </span>
    </button>
  );
}
