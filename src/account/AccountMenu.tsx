import { useEffect, useRef, useState } from 'react';
import { can, type TeamRole } from '@/orders/teamRoles';
import { fetchTeam } from '@/orders/api';
import { badgeFigure, unreadWords } from '@/messages/rules';
import { inboxLabel } from '@/landing/siteNav';
import { useUnread } from '@/messages/unread';
import { openInbox } from '@/messages/inboxWindowState';
import { InboxWindowHost } from '@/messages/InboxWindowHost';
import { SiteSwitcher } from '@/switcher/SiteSwitcher';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { forgetAccount, isDevAccount, useAccount, wasSignedIn, type Account } from './account';
import { effectivePlan } from '@/entitlements/plan';
import { HELP_PATH } from '@/landing/sitePlaces';
import { planPlace } from './planPlace';
import { Avatar } from './Avatar';
import { firstName } from './identity';

/**
 * One account menu for every page (D-204): the studio, the site's header
 * (home, pricing, ordering, the legal pages), the profile, the team console
 * and the admin console. The owner found it different from page to page,
 * and the admin console had no way out but "Open the studio"; now each draws
 * these same pieces, so they cannot drift apart:
 *
 * - `ProfileButton`: the person's avatar and, where there is room, their
 *   first name. Signed in, it is never "Sign in".
 * - `AccountPlaces`: every place the person can go: Open Studio, Home,
 *   Your profile (or Add your name, for an account with none: one entry,
 *   D-231), Team, the Inbox with the unread count (D-206, in place of
 *   D-202's Mentions), and the Admin console for a platform admin. The
 *   current place is marked `aria-current`.
 * - `MorePlaces` (D-231): Plan and billing, Pricing where the plan is
 *   managed elsewhere (so a team member still reaches the prices), and Help.
 *   The site's menu shows them; the studio's has its own plan row and help.
 * - `SignOutRows`: Sign out, and Sign out of every device, each confirmed.
 * - `SiteAccountMenu`: the button and its small window, for the pages
 *   outside the studio. The studio's own window (src/ui/shell/AccountMenu.tsx)
 *   holds the same places and sign-out, with its plan, storage, passkeys and
 *   preferences around them.
 *
 * The menu is a small window rather than a list of commands (as the studio's
 * has been since D-169): it holds links, a disclosure and a confirmation.
 * Escape, a press outside, or the button again close it, and focus goes back
 * to the button.
 */

export type AccountPlace = 'studio' | 'home' | 'designs' | 'profile' | 'team' | 'inbox' | 'admin' | 'other';

/** Leaves the page for `url`: the studio saves the project first; elsewhere a plain visit. */
export type Leave = (url: string) => void;

const plainLeave: Leave = (url) => { location.assign(url); };

/* ── The team role, for "Your team" or "Manage your team" ─────────────── */

const roles = new Map<string, Promise<TeamRole | null>>();

/** The account's role on its team, asked of the server once a page (server/orders/routes.ts `/api/team`). */
export function useTeamRole(account: Account | null): TeamRole | null {
  const id = account !== null && account.plan === 'team' ? account.id : null;
  const [role, setRole] = useState<{ id: string; role: TeamRole | null } | null>(null);
  useEffect(() => {
    if (id === null || isDevAccount()) return undefined;
    let alive = true;
    let asking = roles.get(id);
    if (asking === undefined) {
      asking = fetchTeam().then((result) => (result.ok ? result.data.context?.role ?? null : null)).catch(() => null);
      roles.set(id, asking);
    }
    void asking.then((value) => { if (alive) setRole({ id, role: value }); });
    return () => { alive = false; };
  }, [id]);
  return role !== null && role.id === id ? role.role : null;
}

/** The team console's name in the menu: one name, Team, for every role (D-231); the hint says what the person can do there. */
export function teamPlaceLabel(_role: TeamRole | null): string {
  return 'Team';
}

/* ── The button ───────────────────────────────────────────────────────── */

/**
 * The avatar and, from `nameFrom` up, the first name beside it. Its name for
 * a screen reader starts with "Account" and includes the first name it shows
 * (WCAG 2.5.3).
 */
export function ProfileButton({ account, open, onToggle, size = 32, touch = false, buttonRef, nameClass = 'max-sm:sr-only', unreadBadge = true }: {
  readonly account: Account;
  readonly open: boolean;
  readonly onToggle: (button: HTMLButtonElement) => void;
  readonly size?: number;
  /** 44 pixels to the finger (D-169). */
  readonly touch?: boolean;
  readonly buttonRef?: React.Ref<HTMLButtonElement>;
  /** When the first name is hidden from sight (still read out): on narrow screens by default. */
  readonly nameClass?: string;
  /**
   * The unread count on the avatar (D-206). Off where the inbox button stands
   * beside it (D-208), so the count is shown, and read out, once.
   */
  readonly unreadBadge?: boolean;
}): React.JSX.Element {
  const first = firstName(account.name);
  const counted = useInboxUnread(account);
  const unread = unreadBadge ? counted : 0;
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      title={account.email}
      data-account-button
      data-profile-button
      onClick={(event) => { onToggle(event.currentTarget); }}
      className={`ui-profile-btn relative inline-flex shrink-0 items-center gap-2 rounded-full ${touch ? 'min-h-11 min-w-11 max-[379px]:min-w-9' : 'min-h-9 min-w-9'} ${first === '' ? 'justify-center' : 'pr-2.5 pl-0.5'}`}
    >
      <Avatar person={account} size={size} />
      {unread > 0 && <UnreadBadge count={unread} />}
      {/* The name is "Account: Grace" from the button's own words, so what shows is part of what is read out (WCAG 2.5.3). */}
      <span className="sr-only">{first === '' ? 'Account' : 'Account: '}</span>
      {first !== '' && (
        <span className={`max-w-[9rem] truncate text-[13.5px] font-semibold ${nameClass}`} data-profile-first-name>{first}</span>
      )}
      {unread > 0 && <span className="sr-only">, {unreadWords(unread)}</span>}
    </button>
  );
}

/* ── Unread (D-206) ───────────────────────────────────────────────────── */

/** The Inbox's unread total for someone on a team, polled lightly (src/messages/unread.ts); 0 otherwise. */
function useInboxUnread(account: Account): number {
  return useUnread(account.plan === 'team' && !isDevAccount() ? account.id : null)?.total ?? 0;
}

/** The figure on the avatar: decoration only; the button's name says it in words. */
function UnreadBadge({ count }: { readonly count: number }): React.JSX.Element {
  return (
    <span
      aria-hidden
      data-unread-badge={count}
      className="tabular absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[11px] font-bold leading-none"
      style={{ background: 'var(--c-accent)', color: 'var(--c-accent-ink)', boxShadow: '0 0 0 2px var(--c-panel)' }}
    >
      {badgeFigure(count)}
    </span>
  );
}

/* ── The inbox button (D-208) ─────────────────────────────────────────── */

/** A tray: the inbox. */
function InboxGlyph({ size }: { readonly size: number }): React.JSX.Element {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 13.5 6 5.8A1.6 1.6 0 0 1 7.5 4.7h9a1.6 1.6 0 0 1 1.5 1.1l2.5 7.7" />
      <path d="M3.5 13.5V18a1.5 1.5 0 0 0 1.5 1.5h14a1.5 1.5 0 0 0 1.5-1.5v-4.5h-5l-1.3 2.2h-4.4l-1.3-2.2z" />
    </svg>
  );
}

/**
 * Messages in one press (D-208): the team chat and direct messages were only
 * in the account menu, two presses deep. A link to the Inbox, beside the
 * profile button and never after it, for someone on a team. The count shows
 * on it as a figure and is part of its name ("Messages, 3 unread"), so the
 * figure is never the only sign; nothing shows when nothing is unread.
 * `className` gives it the bar's own look: the site's round icon button or
 * the studio's.
 */
export function InboxButton({ account, className, glyph = 20, leave }: {
  readonly account: Account;
  readonly className: string;
  readonly glyph?: number;
  /** How the link leaves the page: the studio saves the project first. */
  readonly leave?: Leave;
}): React.JSX.Element | null {
  const unread = useInboxUnread(account);
  if (account.plan !== 'team') return null;
  const here = location.pathname.replace(/\/+$/, '') === '/inbox';
  return (
    <a
      href="/inbox"
      aria-label={inboxLabel(unread)}
      title="Inbox"
      aria-current={here ? 'page' : undefined}
      data-inbox-button
      data-inbox-button-unread={unread}
      // Opens the Inbox in a window over this page (D-218); on the Inbox page itself, or with a key held, it is the plain link.
      aria-haspopup={here ? undefined : 'dialog'}
      onClick={(event) => {
        if (here || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        if (openInbox()) { event.preventDefault(); return; }
        if (leave === undefined) return;
        event.preventDefault();
        leave('/inbox');
      }}
      className={`relative shrink-0 no-underline ${className}`}
    >
      <InboxGlyph size={glyph} />
      {unread > 0 && <UnreadBadge count={unread} />}
    </a>
  );
}

/* ── The places ───────────────────────────────────────────────────────── */

function Chevron(): React.JSX.Element {
  return (
    <svg aria-hidden width={12} height={12} viewBox="0 0 12 12" className="ml-auto shrink-0 text-ink-muted">
      <path d="M4.5 2.5 8 6 4.5 9.5" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ITEM = 'ui-menu-item flex w-full items-center gap-3 px-2 py-1.5 text-left text-ink no-underline hover:bg-sunk';

function PlaceLink({ href, label, hint, current, leave, data, onNavigate, phone, count, opensWindow, extra = false, addName = false }: {
  readonly href: string;
  readonly label: string;
  readonly hint?: string;
  readonly current: boolean;
  readonly leave: Leave | undefined;
  readonly data: string;
  /** One of `MorePlaces` (D-231): named `data-account-extra`, so the list of places stays the same. */
  readonly extra?: boolean;
  /** The profile offered as "Add your name" (D-205, D-231). */
  readonly addName?: boolean;
  readonly onNavigate?: (() => void) | undefined;
  readonly phone: boolean;
  /** An unread count beside it (the Inbox), in figures and in words. */
  readonly count?: number;
  /** Opens the place in a window over this page instead, and says whether it did (the Inbox, D-218). */
  readonly opensWindow?: () => boolean;
}): React.JSX.Element {
  const go = (event: React.MouseEvent<HTMLAnchorElement>): void => {
    onNavigate?.();
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    if (!current && opensWindow?.() === true) { event.preventDefault(); return; }
    if (leave === undefined) return;
    event.preventDefault();
    leave(href);
  };
  return (
    <li>
      <a
        href={href}
        aria-current={current ? 'page' : undefined}
        data-account-place={extra ? undefined : data}
        data-account-extra={extra ? data : undefined}
        data-add-name={addName ? '' : undefined}
        data-team-link={data === 'team' ? '' : undefined}
        data-admin-console-link={data === 'admin' ? '' : undefined}
        onClick={go}
        className={`${ITEM} ${phone ? 'min-h-11' : 'min-h-10'} ${current ? 'font-semibold' : ''}`}
      >
        <span className="flex min-w-0 flex-col">
          <span className={current ? 'font-semibold' : 'font-medium'}>{label}</span>
          {hint !== undefined && <span className="text-[12px] text-ink-muted">{hint}</span>}
        </span>
        {count !== undefined && (
          <>
            <span
              aria-hidden
              data-inbox-unread={count}
              className={`tabular ml-auto grid min-w-[22px] shrink-0 place-items-center rounded-full px-1.5 text-[12px] font-semibold leading-[22px] ${count > 0 ? '' : 'text-ink-muted'}`}
              style={count > 0 ? { background: 'var(--chip-on-bg)', color: 'var(--chip-on-ink)' } : undefined}
            >
              {badgeFigure(count)}
            </span>
            <span className="sr-only">{unreadWords(count)}</span>
          </>
        )}
        {current ? <span className={`${count === undefined ? 'ml-auto' : ''} shrink-0 text-[12px] text-ink-muted`}>You are here</span> : <Chevron />}
      </a>
    </li>
  );
}

/**
 * Every place the person can go, in the same order on every page. `leave`
 * is how a link leaves the page (the studio saves first); `onNavigate`
 * closes the menu as a link is followed.
 */
export function AccountPlaces({ account, current, leave, onNavigate, phone = false }: {
  readonly account: Account;
  readonly current: AccountPlace;
  readonly leave?: Leave;
  readonly onNavigate?: () => void;
  readonly phone?: boolean;
}): React.JSX.Element {
  const role = useTeamRole(account);
  const onTeam = account.plan === 'team';
  const common = { leave, onNavigate, phone };
  const unread = useInboxUnread(account);
  const named = account.name.trim() !== '';
  return (
    <nav aria-label="Your places" data-account-places>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        {/* One name for the place (D-231): "Open Studio", as the button that opens it says; "Studio" once in it. */}
        <PlaceLink {...common} href="/studio" label={current === 'studio' ? 'Studio' : 'Open Studio'} current={current === 'studio'} data="studio" />
        {/* Home (D-213): recent designs, what teammates need, and where each design is saved. */}
        <PlaceLink {...common} href="/home" label="Home" hint="Your designs and what needs you" current={current === 'home'} data="home" />
        {/* The library (D-219): every design, with search, stars and the team's. */}
        <PlaceLink {...common} href="/designs" label="Designs" hint="All your designs, starred and shared" current={current === 'designs'} data="designs" />
        {/* One entry for the profile (D-231): "Add your name" while the account has none (D-205), "Your profile" after. */}
        <PlaceLink
          {...common}
          href="/account"
          label={named ? 'Your profile' : 'Add your name'}
          hint="Your name and picture"
          current={current === 'profile'}
          data="profile"
          addName={!named && current !== 'profile'}
        />
        {onTeam && (
          <PlaceLink
            {...common}
            href="/team"
            label={teamPlaceLabel(role)}
            hint={role !== null && can(role, 'invite') ? 'People, invitations, seats and the plan' : 'Your team, its designs and your place on it'}
            current={current === 'team'}
            data="team"
          />
        )}
        {onTeam && (
          <PlaceLink
            {...common}
            href="/inbox"
            label="Inbox"
            hint="Team chat, direct messages, mentions and comments"
            // The site's header names its own pages; the Inbox is known by its address.
            current={current === 'inbox' || location.pathname.replace(/\/+$/, '') === '/inbox'}
            data="inbox"
            count={unread}
            opensWindow={() => openInbox()}
          />
        )}
        {account.role === 'admin' && (
          <PlaceLink {...common} href="/admin" label="Admin console" hint="Orders, users, team seats and security. Asks for your passkey." current={current === 'admin'} data="admin" />
        )}
      </ul>
    </nav>
  );
}

/* ── Signing out ──────────────────────────────────────────────────────── */

/**
 * Sign out, or out of every device: the server ends the session(s), then the
 * home page. Each asks first, in place. Already ended on the server (another
 * device signed out everywhere) is still signed out.
 */
export function SignOutRows({ leave = plainLeave, phone = false, busy: outerBusy = false, onProblem, after }: {
  readonly leave?: Leave;
  readonly phone?: boolean;
  /** Another action of the window's is under way. */
  readonly busy?: boolean;
  readonly onProblem?: (message: string | null) => void;
  /** More rows of the window's own, under these two (the studio's Delete my account). */
  readonly after?: React.ReactNode;
}): React.JSX.Element {
  const [confirming, setConfirming] = useState<null | 'sign-out' | 'everywhere'>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const say = (message: string | null): void => { setProblem(message); onProblem?.(message); };
  const row = `ui-menu-item flex w-full items-center px-2 text-left hover:bg-sunk disabled:opacity-50 ${phone ? 'min-h-11' : 'min-h-10'}`;

  const end = async (everywhere: boolean): Promise<void> => {
    say(null);
    if (isDevAccount()) { forgetAccount(); leave('/'); return; }
    setBusy(true);
    const api = await import('./api');
    const result = await (everywhere ? api.signOutEverywhere() : api.signOut());
    setBusy(false);
    if (!result.ok && result.status !== 401) { say(result.message); return; }
    forgetAccount();
    leave('/');
  };

  return (
    <div className="flex flex-col" data-sign-out-rows>
      {onProblem === undefined && problem !== null && (
        <p role="alert" data-account-problem className="m-0 mb-1 rounded-md px-2 py-1.5 text-[12.5px]" style={{ color: 'var(--c-danger)' }}>{problem}</p>
      )}
      {confirming !== null ? (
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
          <button type="button" data-sign-out disabled={busy || outerBusy} onClick={() => { setConfirming('sign-out'); }} className={row}>
            Sign out
          </button>
          <button type="button" data-sign-out-everywhere disabled={busy || outerBusy} onClick={() => { setConfirming('everywhere'); }} className={row}>
            Sign out of every device
          </button>
          {after}
        </>
      )}
    </div>
  );
}

/* ── The site's menu ──────────────────────────────────────────────────── */

/**
 * Who is signed in, at the top of the window: the avatar, the name and the
 * address. An account with no name yet (one made by an emailed code) is
 * offered "Add your name" in the places below, as the profile's own entry
 * (D-205, D-231), so it is never offered twice.
 */
export function AccountIdentity({ account, size = 40 }: {
  readonly account: Account;
  readonly size?: number;
  /** Kept for callers from before D-231; the identity holds no link now. */
  readonly leave?: Leave;
  readonly onNavigate?: () => void;
}): React.JSX.Element {
  const named = account.name.trim() !== '';
  return (
    <div className="flex items-center gap-3 px-2 pb-3 pt-2">
      <Avatar person={account} size={size} />
      <div className="min-w-0">
        <p className="ui-dialog-title m-0 truncate" data-account-state="signed-in">{named ? account.name : account.email}</p>
        <p className="ui-dialog-note m-0 truncate">{named ? account.email : account.role === 'admin' ? 'Signed in, admin' : 'Signed in'}</p>
      </div>
    </div>
  );
}

/* ── Plan, prices and help (D-231) ─────────────────────────────────────── */

const PLAN_NAMES = { free: 'Free', pro: 'Pro', team: 'Team' } as const;

/**
 * Plan and billing, Pricing and Help, under the places in the site's menu
 * (D-231). Plan and billing goes where the plan is managed or explained
 * (`planPlace`, D-205). Where that is not the prices (anyone on a team),
 * Pricing follows, so a team member still reaches the plans and what they
 * cost. Help is the site's Help page.
 */
export function MorePlaces({ account, leave, onNavigate, phone = false }: {
  readonly account: Account;
  readonly leave?: Leave;
  readonly onNavigate?: () => void;
  readonly phone?: boolean;
}): React.JSX.Element {
  const role = useTeamRole(account);
  const plan = effectivePlan(account.plan, account.planEndsAt, Date.now());
  const planHref = planPlace(account.plan, role);
  const manages = role !== null && can(role, 'invite');
  const here = location.pathname.replace(/\/+$/, '');
  const common = { leave, onNavigate, phone, extra: true };
  return (
    <nav aria-label="Plan and help" data-account-more>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        <PlaceLink
          {...common}
          href={planHref}
          label="Plan and billing"
          hint={plan === 'team' && !manages ? 'Team plan, managed by your team’s owner' : `${PLAN_NAMES[plan]} plan`}
          current={here === planHref}
          data="plan"
        />
        {planHref !== '/pricing' && (
          <PlaceLink {...common} href="/pricing" label="Pricing" hint="Every plan and what it costs" current={here === '/pricing'} data="pricing" />
        )}
        <PlaceLink {...common} href={HELP_PATH} label="Help" hint="Getting started, shortcuts and how to reach us" current={here === HELP_PATH} data="help" />
      </ul>
    </nav>
  );
}

/**
 * The account in the site's bar, the team console's and the admin
 * console's (D-204): signed in, the profile button and its window; while the
 * account is being asked for in a browser that was signed in, a quiet place
 * for it (never "Sign in"); signed out, whatever the page offers instead
 * (`signedOut`), usually Sign in.
 */
export function SiteAccountMenu({ current, signedOut = null, size = 32 }: {
  readonly current: AccountPlace;
  readonly signedOut?: React.ReactNode;
  readonly size?: number;
}): React.JSX.Element | null {
  const state = useAccount();
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  if (state.status === 'checking') {
    return wasSignedIn()
      ? <span aria-hidden data-profile-pending className="inline-block shrink-0 rounded-full bg-sunk" style={{ width: size, height: size }} />
      : <>{signedOut}</>;
  }
  if (state.status === 'signed-out') return <>{signedOut}</>;
  const account = state.account;
  return (
    <>
      {/* Messages, then the profile: the profile stays the last thing in the bar (D-205, D-208). */}
      <InboxButton account={account} className="grid size-11 place-items-center rounded-full text-ink-muted hover:bg-sunk hover:text-ink" />
      {/* Where Messages opens the Inbox, over this page (D-218). */}
      <InboxWindowHost account={account} />
      {/* Ctrl+K, or ⌘K on a Mac: find a design from any page of the site (D-222). */}
      <SiteSwitcher />
      <ProfileButton
        account={account}
        size={size}
        unreadBadge={false}
        open={at !== null}
        buttonRef={button}
        onToggle={(el) => {
          const rect = el.getBoundingClientRect();
          setAt(at !== null ? null : { top: rect.bottom + 8, right: Math.max(8, window.innerWidth - rect.right) });
        }}
      />
      {at !== null && <SiteAccountWindow account={account} current={current} at={at} anchor={button} onClose={() => { setAt(null); }} />}
    </>
  );
}

function SiteAccountWindow({ account, current, at, anchor, onClose }: {
  readonly account: Account;
  readonly current: AccountPlace;
  readonly at: { readonly top: number; readonly right: number };
  readonly anchor: React.RefObject<HTMLButtonElement>;
  readonly onClose: () => void;
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [narrow] = useState(() => window.innerWidth < 640);
  useDialogFocus(box, { onEscape: onClose });

  // A press anywhere else closes it; the sign-in sheet over it counts as part of it.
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

  return (
    <div
      ref={box}
      role="dialog"
      aria-label="Account"
      data-account-menu
      data-site-account-menu
      className={`glass ui-menu ui-menu--window fixed z-[60] flex flex-col overflow-y-auto p-2 text-left text-ink ${narrow ? 'inset-x-2 text-[14px]' : 'w-[320px] text-[13px]'}`}
      style={{ top: at.top, ...(narrow ? {} : { right: at.right }), maxHeight: `calc(100dvh - ${String(at.top + 12)}px)` }}
    >
      <AccountIdentity account={account} onNavigate={onClose} />
      <div className="border-t border-edge px-1 py-2">
        <AccountPlaces account={account} current={current} phone={narrow} onNavigate={onClose} />
      </div>
      <div className="border-t border-edge px-1 py-2">
        <MorePlaces account={account} phone={narrow} onNavigate={onClose} />
      </div>
      <div className="border-t border-edge px-1 pt-2">
        <SignOutRows phone={narrow} />
      </div>
    </div>
  );
}
