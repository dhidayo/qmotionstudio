import { useEffect, useRef, useState } from 'react';
import { can, type TeamRole } from '@/orders/teamRoles';
import { fetchTeam } from '@/orders/api';
import { teamApi } from '@/cloud/teamApi';
import { designLink, type MentionSummary } from '@/cloud/teamDesigns';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { forgetAccount, isDevAccount, useAccount, wasSignedIn, type Account } from './account';
import { Avatar } from './Avatar';
import { homeLinkProps } from './home';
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
 * - `AccountPlaces`: every place the person can go: Open the studio, Home,
 *   Your profile, Your team (a member) or Manage your team (its owner and
 *   admins), Mentions with the unread count, and the Admin console for a
 *   platform admin. The current place is marked `aria-current`.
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

export type AccountPlace = 'studio' | 'home' | 'profile' | 'team' | 'admin' | 'other';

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

/** The team console's name in the menu: what the person can do there. */
export function teamPlaceLabel(role: TeamRole | null): string {
  return role !== null && can(role, 'invite') ? 'Manage your team' : 'Your team';
}

/* ── The button ───────────────────────────────────────────────────────── */

/**
 * The avatar and, from `nameFrom` up, the first name beside it. Its name for
 * a screen reader starts with "Account" and includes the first name it shows
 * (WCAG 2.5.3).
 */
export function ProfileButton({ account, open, onToggle, size = 32, touch = false, buttonRef, nameClass = 'max-sm:sr-only' }: {
  readonly account: Account;
  readonly open: boolean;
  readonly onToggle: (button: HTMLButtonElement) => void;
  readonly size?: number;
  /** 44 pixels to the finger (D-169). */
  readonly touch?: boolean;
  readonly buttonRef?: React.Ref<HTMLButtonElement>;
  /** When the first name is hidden from sight (still read out): on narrow screens by default. */
  readonly nameClass?: string;
}): React.JSX.Element {
  const first = firstName(account.name);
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
      className={`ui-profile-btn inline-flex shrink-0 items-center gap-2 rounded-full ${touch ? 'min-h-11 min-w-11' : 'min-h-9 min-w-9'} ${first === '' ? 'justify-center' : 'pr-2.5 pl-0.5'}`}
    >
      <Avatar person={account} size={size} />
      {/* The name is "Account: Grace" from the button's own words, so what shows is part of what is read out (WCAG 2.5.3). */}
      <span className="sr-only">{first === '' ? 'Account' : 'Account: '}</span>
      {first !== '' && (
        <span className={`max-w-[9rem] truncate text-[13.5px] font-semibold ${nameClass}`} data-profile-first-name>{first}</span>
      )}
    </button>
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

function PlaceLink({ href, label, hint, current, leave, data, onNavigate, home = false, phone }: {
  readonly href: string;
  readonly label: string;
  readonly hint?: string;
  readonly current: boolean;
  readonly leave: Leave | undefined;
  readonly data: string;
  readonly onNavigate?: (() => void) | undefined;
  readonly home?: boolean;
  readonly phone: boolean;
}): React.JSX.Element {
  const go = (event: React.MouseEvent<HTMLAnchorElement>): void => {
    onNavigate?.();
    if (leave === undefined || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    leave(href);
  };
  const homeProps = home ? homeLinkProps() : null;
  return (
    <li>
      <a
        href={href}
        aria-current={current ? 'page' : undefined}
        data-account-place={data}
        data-team-link={data === 'team' ? '' : undefined}
        data-admin-console-link={data === 'admin' ? '' : undefined}
        onAuxClick={homeProps?.onAuxClick}
        onClick={(event) => { homeProps?.onClick(event); go(event); }}
        className={`${ITEM} ${phone ? 'min-h-11' : 'min-h-10'} ${current ? 'font-semibold' : ''}`}
      >
        <span className="flex min-w-0 flex-col">
          <span className={current ? 'font-semibold' : 'font-medium'}>{label}</span>
          {hint !== undefined && <span className="text-[12px] text-ink-muted">{hint}</span>}
        </span>
        {current ? <span className="ml-auto shrink-0 text-[12px] text-ink-muted">You are here</span> : <Chevron />}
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
  return (
    <nav aria-label="Your places" data-account-places>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
        <PlaceLink {...common} href="/studio" label="Open the studio" current={current === 'studio'} data="studio" />
        <PlaceLink {...common} href="/" label="Home" current={current === 'home'} data="home" home />
        <PlaceLink {...common} href="/account" label="Your profile" hint="Your name and picture" current={current === 'profile'} data="profile" />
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
        {onTeam && <Mentions account={account} leave={leave ?? plainLeave} phone={phone} />}
        {account.role === 'admin' && (
          <PlaceLink {...common} href="/admin" label="Admin console" hint="Orders, users, team seats and security. Asks for your passkey." current={current === 'admin'} data="admin" />
        )}
      </ul>
    </nav>
  );
}

/**
 * "Mentions" (D-202): the unread count, and when opened the latest
 * mentions, each a link that opens the studio on that design and comment.
 * Reading the thread there marks it read.
 */
function Mentions({ account, leave, phone }: { readonly account: Account; readonly leave: Leave; readonly phone: boolean }): React.JSX.Element | null {
  const [answer, setAnswer] = useState<{ mentions: MentionSummary[]; unread: number } | null>(null);
  const [open, setOpen] = useState(false);
  const id = isDevAccount() ? null : account.id;
  useEffect(() => {
    if (id === null) return undefined;
    const life = { alive: true };
    void teamApi.mentions().then((result) => { if (life.alive && result.ok) setAnswer(result.data); });
    return () => { life.alive = false; };
  }, [id]);
  if (answer === null) return null;
  const listId = 'account-mentions';
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => { setOpen(!open); }}
        data-mentions-button
        className={`${ITEM} ${phone ? 'min-h-11' : 'min-h-10'}`}
      >
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">Mentions</span>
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
    </li>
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
 * offered "Add your name", to the profile (D-205), so the button shows more
 * than a single letter.
 */
export function AccountIdentity({ account, size = 40, leave, onNavigate }: {
  readonly account: Account;
  readonly size?: number;
  /** How the link leaves the page: the studio saves the project first. */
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
        {!named && (
          <a
            href="/account"
            data-add-name
            onClick={(event) => {
              onNavigate?.();
              if (leave === undefined || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              leave('/account');
            }}
            // 44 pixels to the finger on a phone or a touch screen (D-169).
            className="inline-flex min-h-8 items-center text-[13px] font-semibold text-ink underline underline-offset-2 max-sm:min-h-11 pointer-coarse:min-h-11"
          >
            Add your name
          </a>
        )}
      </div>
    </div>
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
      <ProfileButton
        account={account}
        size={size}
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
      <div className="border-t border-edge px-1 pt-2">
        <SignOutRows phone={narrow} />
      </div>
    </div>
  );
}
