import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useEditor } from '@/state/store';
import { applyThemeChoice, readThemeChoice, type ThemeChoice } from '@/entry/theme';
import { forgetAccount, getAccountState, onTrial, refreshAccount, useAccount, type Account } from '@/account/account';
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
import { AccountIdentity, AccountPlaces, InboxButton, ProfileButton, SignOutRows, useTeamRole } from '@/account/AccountMenu';
import { STORAGE_PLACE, planPlace } from '@/account/planPlace';
import { HELP_PATH } from '@/landing/sitePlaces';

/**
 * The account: a circle at the end of the top bar, and its menu (D-175, D-187).
 *
 * The owner: "the profile picture circle and when you click, I have your
 * accounts and subscription, preference, and sign out." With real accounts
 * (D-187) it shows the account's email and plan, the storage this device
 * holds, and what can be done with the account: its passkeys (listed,
 * renamed, removed, added: D-192), sign out, sign out of every device,
 * delete it. Every place the person can go is here too, the same list as the
 * site's account menu (D-204): the studio, home, the profile, the team, its
 * mentions and, for an admin, the admin console. Deleting needs a fresh code or a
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
// The button is the person's avatar and first name when signed in (D-204), the same as on every page.
export function AccountButton({ phone = false }: { phone?: boolean }): React.JSX.Element {
  /** Where the window opens: under the circle, wherever the bar puts it. Null while closed. */
  const [top, setTop] = useState<number | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const account = useAccount().account;
  const open = top !== null;
  const toggle = (el: HTMLButtonElement): void => { setTop(open ? null : el.getBoundingClientRect().bottom + 6); };
  return (
    <>
      {account !== null ? (
        // Signed in (D-204): the person's avatar, and on a wide screen their first name; the same button as the site's.
        // On a computer, Messages stands just before it (D-208); the phone's bar has no room, so its avatar keeps the count.
        // The first name shows from 1536 pixels up (D-218), where the bar has room; the avatar alone below that.
        <>
          {!phone && (
            <InboxButton
              account={account}
              glyph={18}
              leave={(url) => { saveAndLeave(useEditor.getState().project, url); }}
              className="ui-iconbtn grid size-9 place-items-center rounded-full"
            />
          )}
          <ProfileButton account={account} open={open} onToggle={toggle} buttonRef={button} size={phone ? 32 : 30} touch={phone} nameClass={phone ? 'sr-only' : 'max-2xl:sr-only'} unreadBadge={phone} />
        </>
      ) : (
        <button
          ref={button}
          type="button"
          aria-label="Account"
          aria-haspopup="dialog"
          aria-expanded={open}
          title="Your account, plan and preferences"
          data-account-button
          onClick={(event) => { toggle(event.currentTarget); }}
          // 44px to the finger on a phone (D-169); the circle itself stays small.
          className={`grid shrink-0 place-items-center rounded-full ${phone ? 'size-11 max-[379px]:w-9' : 'size-9'}`}
        >
          <span className={CIRCLE + ' size-8'}>
            <PersonGlyph />
          </span>
        </button>
      )}
      {top !== null && <AccountWindow anchor={button} top={top} phone={phone} onClose={() => { setTop(null); }} />}
    </>
  );
}

/** The circle signed out: a neutral person. Signed in, the account's own avatar (D-204). */
const CIRCLE = 'grid place-items-center rounded-full border border-edge-strong bg-sunk text-ink';

function PersonGlyph(): React.JSX.Element {
  return (
    <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round">
      <circle cx="12" cy="8.5" r="3.6" />
      <path d="M4.8 20c1.2-3.6 4-5.4 7.2-5.4s6 1.8 7.2 5.4" />
    </svg>
  );
}

/** "12.4 MB", for the storage this device holds: decimal units, as everywhere else (1 GB is 1,000,000,000 bytes). */
function bytes(n: number): string {
  if (n < 1_000_000) return `${String(Math.max(1, Math.round(n / 1_000)))} KB`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(1)} MB`;
  return `${(n / 1_000_000_000).toFixed(1)} GB`;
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

type Confirming = null | 'delete';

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
  const role = useTeamRole(account);
  const planHref = planPlace(account?.plan ?? 'free', role);
  /** A link in the window: closes it, and leaves through `leave`, unless opened in a new tab. */
  const follow = (event: React.MouseEvent<HTMLAnchorElement>, url: string): void => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    onClose();
    leave(url);
  };

  const enter = (): void => {
    void requestSignIn({ leave }).then((signedIn) => {
      if (!signedIn) return;
      // The button pressed is gone; focus stays in the window, on what took its place.
      requestAnimationFrame(() => { box.current?.querySelector<HTMLElement>('[data-add-passkey]')?.focus(); });
    });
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
      {account !== null ? <AccountIdentity account={account} leave={leave} onNavigate={onClose} /> : (
        <div className="flex items-center gap-3 px-2 pb-3 pt-2">
          <span className={CIRCLE + ' size-10'}><PersonGlyph /></span>
          <div className="min-w-0">
            <p className="ui-dialog-title m-0 truncate" data-account-state="signed-out">Not signed in</p>
            <p className="ui-dialog-note m-0">Everything works signed out. Exports with Pro features ask you to sign in.</p>
          </div>
        </div>
      )}

      {/*
        * Every place the person can go (D-204): the same list, in the same
        * order, as the site's account menu (src/account/AccountMenu.tsx):
        * the studio, home, the profile, the team console (D-201) and its
        * Mentions (D-202), and for an admin the admin console (D-189, D-192),
        * whose role is the server's and is checked again there. Leaving
        * saves the project first.
        */}
      {account !== null && (
        <section className="flex flex-col gap-1.5 border-t border-edge px-1 py-2" aria-label="Go to">
          <AccountPlaces account={account} current="studio" leave={leave} onNavigate={onClose} phone={phone} />
        </section>
      )}

      <Section title="Your account and plan">
        {/*
          * What you see, you can click (D-205): the plan goes where it is
          * managed or explained: a team's owner and admins to its plan and
          * seats, a member to the team, anyone else to the plans.
          */}
        <a
          href={planHref}
          data-plan-link
          onClick={(event) => { follow(event, planHref); }}
          className="ui-menu-item -mx-2 flex min-h-11 items-center justify-between gap-3 px-2 text-ink no-underline hover:bg-sunk"
        >
          {/* One name for it on every menu (D-231). */}
          <span>Plan and billing</span>
          <span className="ml-auto font-semibold" data-plan>{account ? planLine(account) : 'Free'}</span>
          <PlaceChevron />
        </a>
        {/* Where the plan is managed elsewhere (a team), the prices are still one press away (D-231). */}
        {planHref !== '/pricing' && (
          <a
            href="/pricing"
            data-pricing-link
            onClick={(event) => { follow(event, '/pricing'); }}
            className="ui-menu-item -mx-2 flex min-h-11 items-center justify-between gap-3 px-2 text-ink no-underline hover:bg-sunk"
          >
            <span>Pricing</span>
            <span className="ml-auto text-[12px] text-ink-muted">Every plan and what it costs</span>
            <PlaceChevron />
          </a>
        )}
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
              {/* Where the plans' storage is explained (D-205). */}
              <a
                id="cloud-usage-label"
                href={STORAGE_PLACE}
                data-storage-link
                onClick={(event) => { follow(event, STORAGE_PLACE); }}
                className={`inline-flex items-center text-ink underline decoration-edge-strong underline-offset-2 ${phone ? 'min-h-11' : 'min-h-8'}`}
              >
                Stored in your account
              </a>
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
            ? 'Your designs are kept in this browser, on this device, signed in or not.'
            : `Your designs are kept on this device and saved to your account, so they open on your other devices. The newest ${cloud === 'unavailable' ? 'few' : String(cloud.versionsKept)} versions of each are kept.`}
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
          {/* Named for what it opens (D-231); Help itself is the page below. */}
          <span>{keyboard ? 'Keyboard shortcuts' : 'Touch gestures'}</span>
          {keyboard && <span className="text-[12px] text-ink-faint">?</span>}
        </button>
        {/* The site's Help page (D-231), in a new tab like the legal pages, so the design stays open. */}
        <a
          href={HELP_PATH}
          target="_blank"
          rel="noopener"
          data-help-link
          className="ui-menu-item flex min-h-11 w-full items-center justify-between px-2 text-ink no-underline hover:bg-sunk"
        >
          <span>Help<span className="sr-only"> (opens in a new tab)</span></span>
          <span className="text-[12px] text-ink-faint">Getting started and how to reach us</span>
        </a>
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
        ) : (
          <SignOutRows
            leave={leave}
            phone={phone}
            busy={busy}
            onProblem={setProblem}
            after={(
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
            )}
          />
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
          <p>Designs on this device stay on this device. You can keep working on them signed out.</p>
          <p>We delete your account details within 30 days. Order records are kept for 6 years because tax law requires it.</p>
          <p>Next, confirm it is you with a code or your passkey.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/** The places' chevron (src/account/AccountMenu.tsx), on the rows that are links. */
function PlaceChevron(): React.JSX.Element {
  return (
    <svg aria-hidden width={12} height={12} viewBox="0 0 12 12" className="shrink-0 text-ink-muted">
      <path d="M4.5 2.5 8 6 4.5 9.5" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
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
