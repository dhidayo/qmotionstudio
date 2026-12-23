import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { BRAND } from '@/brand';
import { isDevAccount, useAccount, wasSignedIn, type Account } from '@/account/account';
import { AccountIdentity, AccountPlaces, MorePlaces, SignOutRows, SiteAccountMenu, useTeamRole, type AccountPlace } from '@/account/AccountMenu';
import { can } from '@/orders/teamRoles';
import { requestSignIn } from '@/account/signIn';
import { cloudApi } from '@/cloud/api';
import type { CloudUsage } from '@/cloud/rules';
import { effectivePlan } from '@/entitlements/plan';
import { badgeFigure, unreadWords } from '@/messages/rules';
import { useUnread } from '@/messages/unread';
import { LEGAL_PAGES } from '@/legal/pages';
import { Mark, ThemeButton } from '@/landing/chrome';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { SiteSwitcher } from '@/switcher/SiteSwitcher';
import { chord, isApplePlatform } from '@/ui/shell/platform';
import type { Remote } from '@/home/useHome';
import '@/landing/landing.css';
import './shell.css';
import { DesignsIcon, FileIcon, FoldIcon, HelpIcon, HomeIcon, PlanIcon, ImageIcon, InboxIcon, PersonIcon, PlusIcon, SearchIcon, TeamIcon, UpgradeIcon, VideoIcon } from './icons';
import { planHref, readRail, shellNavItems, showsUpgrade, storageAllowance, storageBytes, storagePercent, writeRail, type ShellNavId, type ShellNavItem, type ShellPage, type ShellViewer } from './nav';
import { useDesignFile } from './useDesignFile';

/**
 * The app shell (D-229): the frame around the signed-in site pages (Home,
 * the Inbox, the profile, the team console and the admin console), so every
 * page has the same way to every other.
 *
 * - A computer (1024 pixels and wider): a labelled sidebar, which folds to a
 *   rail of icons with short labels (remembered on this device).
 * - A tablet (600 to 1023): the rail only.
 * - A phone (under 600): a tab bar of five at the foot, with Create and You
 *   opening sheets.
 *
 * Across the top on every size: the logo (Home), "Search designs" (the quick
 * switcher listens for `stovida:open-switcher`), and the account: the Inbox
 * button and the profile, or Sign in. The pricing, ordering and legal pages
 * keep the site's own bar.
 */

/** The event the quick switcher (Ctrl+K) listens for, so the shell never needs its code. */
export const OPEN_SWITCHER_EVENT = 'stovida:open-switcher';

export function openSwitcher(): void {
  window.dispatchEvent(new CustomEvent(OPEN_SWITCHER_EVENT));
}

/* ── What a page inside the shell can use ─────────────────────────────── */

type ShellApi = {
  /** Opens the design file picker. */
  readonly openFile: () => void;
  /** A design file is being read. */
  readonly fileBusy: boolean;
};

const ShellContext = createContext<ShellApi>({ openFile: () => undefined, fileBusy: false });

export function useShell(): ShellApi {
  return useContext(ShellContext);
}

/* ── Who is looking ───────────────────────────────────────────────────── */

function useShellViewer(): { readonly viewer: ShellViewer; readonly account: Account | null } {
  const state = useAccount();
  if (state.status === 'signed-in') {
    const account = state.account;
    return { viewer: { status: 'signed-in', plan: effectivePlan(account.plan, account.planEndsAt, Date.now()), onTeam: account.plan === 'team' }, account };
  }
  if (state.status === 'checking' && wasSignedIn()) return { viewer: { status: 'pending' }, account: null };
  return { viewer: { status: 'signed-out' }, account: null };
}

/** Where "Plan and billing" goes for this account (the team console's plan, or the plans). */
function usePlanHref(account: Account | null): string {
  const role = useTeamRole(account);
  return planHref(account?.plan === 'team', role !== null && can(role, 'see-billing'));
}

/** The account's storage, asked here unless the page already has it (Home does). */
function useStorage(account: Account | null, given: Remote<CloudUsage> | null | undefined): CloudUsage | null {
  const serverId = account !== null && !isDevAccount() ? account.id : null;
  const ask = given === undefined && serverId !== null;
  const [asked, setAsked] = useState<CloudUsage | null>(null);
  useEffect(() => {
    if (!ask) return undefined;
    let alive = true;
    void cloudApi.usage().then((result) => { if (alive && result.ok) setAsked(result.data); }).catch(() => undefined);
    return () => { alive = false; };
  }, [ask, serverId]);
  if (given !== undefined) return given?.state === 'ready' ? given.data : null;
  return ask ? asked : null;
}

function subscribeMedia(query: string): (tell: () => void) => () => void {
  return (tell) => {
    if (typeof matchMedia !== 'function') return () => undefined;
    const list = matchMedia(query);
    list.addEventListener('change', tell);
    return () => { list.removeEventListener('change', tell); };
  };
}

function useMedia(query: string): boolean {
  const subscribe = useCallback((tell: () => void) => subscribeMedia(query)(tell), [query]);
  return useSyncExternalStore(subscribe, () => typeof matchMedia === 'function' && matchMedia(query).matches, () => false);
}

const PLACE: Readonly<Record<ShellPage, AccountPlace>> = {
  home: 'home',
  designs: 'designs',
  inbox: 'inbox',
  account: 'profile',
  team: 'team',
  admin: 'admin',
};

const ICON: Readonly<Record<ShellNavId, (props: { size?: number }) => React.JSX.Element>> = {
  home: HomeIcon,
  designs: DesignsIcon,
  inbox: InboxIcon,
  team: TeamIcon,
  'create-team': TeamIcon,
};

/* ── The shell ────────────────────────────────────────────────────────── */

export function AppShell({ page, usage, children }: {
  readonly page: ShellPage;
  /** The account's storage when the page has already asked for it; left out, the shell asks. */
  readonly usage?: Remote<CloudUsage> | null;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const { viewer, account } = useShellViewer();
  const wide = useMedia('(min-width: 1024px)');
  const [folded, setFolded] = useState(readRail);
  const rail = !wide || folded;
  const file = useDesignFile();
  const unread = useUnread(account !== null && account.plan === 'team' && !isDevAccount() ? account.id : null)?.total ?? 0;
  const storage = useStorage(account, usage);
  const [sheet, setSheet] = useState<'create' | 'you' | null>(null);
  const items = shellNavItems(viewer, page);
  const plan = usePlanHref(account);
  const api = { openFile: file.pick, fileBusy: file.busy };

  const fold = (): void => { setFolded((was) => { writeRail(!was); return !was; }); };

  return (
    <ShellContext.Provider value={api}>
      <div className="lp sh" data-shell data-shell-page={page} data-shell-rail={rail ? 'true' : 'false'} data-shell-viewer={viewer.status}>
        <a href="#main" className="lp-skip">Skip to content</a>
        <TopBar page={page} />
        <div className="sh-side" data-shell-side>
          <CreateMenu rail={rail} onOpenFile={file.pick} busy={file.busy} />
          <nav aria-label="Main" className="sh-nav" data-shell-nav="side">
            <ul>
              {items.map((item) => <SideLink key={item.id} item={item} unread={unread} />)}
            </ul>
          </nav>
          <div className="sh-side-foot">
            {storage !== null && <StorageMeter usage={storage} />}
            <ul className="sh-foot-links">
              {showsUpgrade(viewer) && (
                <li>
                  <a href="/pricing" className="sh-item sh-item--upgrade" data-shell-upgrade>
                    <UpgradeIcon /><span className="sh-item-label">Upgrade</span><span className="sh-item-short" aria-hidden>Upgrade</span>
                  </a>
                </li>
              )}
              {viewer.status === 'signed-in' && !showsUpgrade(viewer) && (
                <li>
                  <a href={plan} className="sh-item" data-shell-plan>
                    <PlanIcon /><span className="sh-item-label">Plan and billing</span><span className="sh-item-short" aria-hidden>Plan</span>
                  </a>
                </li>
              )}
              <li>
                <a href="/help" className="sh-item" aria-current={location.pathname.replace(/\/+$/, '') === '/help' ? 'page' : undefined} data-shell-help>
                  <HelpIcon /><span className="sh-item-label">Help</span><span className="sh-item-short" aria-hidden>Help</span>
                </a>
              </li>
            </ul>
            {wide && (
              <button
                type="button"
                className="sh-item sh-fold"
                aria-pressed={folded}
                data-shell-fold
                onClick={fold}
              >
                <FoldIcon open={!folded} />
                <span className={rail ? 'sr-only' : 'sh-item-label'}>Collapse sidebar</span>
              </button>
            )}
          </div>
        </div>
        <div className="sh-body">
          <main id="main" tabIndex={-1} className="sh-main">
            {file.input}
            {file.problem !== null && <p role="alert" className="sh-problem" data-home-file-problem>{file.problem}</p>}
            {children}
          </main>
          <ShellFooter />
        </div>
        <TabBar items={items} viewer={viewer} page={page} unread={unread} sheet={sheet} onSheet={setSheet} />
        {sheet === 'create' && (
          <Sheet title="Create" kind="create" onClose={() => { setSheet(null); }}>
            <CreateChoices busy={file.busy} onOpenFile={() => { setSheet(null); file.pick(); }} />
          </Sheet>
        )}
        {sheet === 'you' && (
          <Sheet title={account === null ? 'You' : 'Your account'} kind="you" onClose={() => { setSheet(null); }}>
            <YouChoices account={account} page={page} onClose={() => { setSheet(null); }} />
          </Sheet>
        )}
        {/*
          The quick switcher (D-222), signed in or out: "Search designs" above and Ctrl+K (⌘K)
          open it. The account menu mounts one too; only the first on the page answers (switcherState).
        */}
        <SiteSwitcher />
      </div>
    </ShellContext.Provider>
  );
}

/* ── The top bar ──────────────────────────────────────────────────────── */

function TopBar({ page }: { readonly page: ShellPage }): React.JSX.Element {
  const apple = isApplePlatform();
  return (
    <header className="sh-top glass" data-shell-top>
      <a href="/home" className="sh-brand" aria-label={`${BRAND.name}, Home`} aria-current={page === 'home' ? 'page' : undefined} data-site-brand>
        <Mark size={26} />
        <span className="sh-brand-name">{BRAND.name}</span>
      </a>
      <button
        type="button"
        className="sh-search"
        aria-keyshortcuts={apple ? 'Meta+K' : 'Control+K'}
        data-shell-search
        onClick={openSwitcher}
      >
        <SearchIcon size={18} />
        <span className="sh-search-label">Search designs</span>
        <kbd className="sh-kbd" aria-hidden>{chord('mod+K', apple)}</kbd>
      </button>
      <div className="sh-top-end">
        <ThemeButton className="sh-hide-phone" />
        <SiteAccountMenu
          current={PLACE[page]}
          signedOut={(
            <button
              type="button"
              className="ui-btn ui-btn--secondary sh-signin"
              data-sign-in
              onClick={() => { void requestSignIn({ returnTo: `${location.pathname}${location.search}` }); }}
            >
              Sign in
            </button>
          )}
        />
      </div>
    </header>
  );
}

/* ── The sidebar ──────────────────────────────────────────────────────── */

function Badge({ count }: { readonly count: number }): React.JSX.Element | null {
  if (count <= 0) return null;
  // The figure only; the words are in the label, so the name reads "Inbox, 4 unread".
  return <span aria-hidden className="sh-badge" data-shell-unread={count}>{badgeFigure(count)}</span>;
}

function SideLink({ item, unread }: { readonly item: ShellNavItem; readonly unread: number }): React.JSX.Element {
  const Icon = ICON[item.id];
  return (
    <li>
      <a
        href={item.href}
        className="sh-item"
        aria-current={item.current ? 'page' : undefined}
        data-shell-link={item.id}
      >
        <Icon />
        {/*
          The Inbox says its unread count in words as part of its name, "Inbox, 4 unread" (D-231); the figure
          on it is decoration. Words inside the link rather than an aria-label, so the name starts with what it shows.
        */}
        <span className="sh-item-label">{item.label}{item.id === 'inbox' && unread > 0 && <span className="sr-only">, {unreadWords(unread)}</span>}</span>
        <span className="sh-item-short" aria-hidden>{item.short}</span>
        {item.id === 'inbox' && <Badge count={unread} />}
      </a>
    </li>
  );
}

/** What Create offers, in the sidebar's menu and the phone's sheet alike. */
function CreateChoices({ busy, onOpenFile, onFollow }: { readonly busy: boolean; readonly onOpenFile: () => void; readonly onFollow?: () => void }): React.JSX.Element {
  return (
    <ul className="sh-choices" data-shell-create-choices>
      <li><a href="/studio?new=video" onClick={onFollow} data-shell-new="video"><VideoIcon /><span>New video</span></a></li>
      <li><a href="/studio?new=image" onClick={onFollow} data-shell-new="image"><ImageIcon /><span>New image</span></a></li>
      <li>
        <button type="button" onClick={onOpenFile} disabled={busy} data-shell-open-file>
          <FileIcon /><span>{busy ? 'Opening…' : 'Open a design file…'}</span>
        </button>
      </li>
    </ul>
  );
}

/**
 * The sidebar's Create: a disclosure, as Home's was (D-213). Escape or a
 * press elsewhere closes it, and focus goes back to the button.
 */
function CreateMenu({ rail, onOpenFile, busy }: { readonly rail: boolean; readonly onOpenFile: () => void; readonly busy: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return undefined;
    const away = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target && (panel.current?.contains(target) || button.current?.contains(target))) return;
      setOpen(false);
    };
    const key = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div className="sh-create">
      <button
        ref={button}
        type="button"
        className="sh-create-btn"
        aria-expanded={open}
        aria-controls={id}
        data-home-create-button
        onClick={() => { setOpen((o) => !o); }}
      >
        <PlusIcon />
        <span className={rail ? 'sh-item-short' : ''}>Create</span>
      </button>
      <div ref={panel} id={id} className="sh-create-panel ui-menu" hidden={!open} data-home-create-menu>
        <CreateChoices busy={busy} onOpenFile={() => { setOpen(false); onOpenFile(); }} onFollow={() => { setOpen(false); }} />
      </div>
    </div>
  );
}

function StorageMeter({ usage }: { readonly usage: CloudUsage }): React.JSX.Element {
  const percent = storagePercent(usage.usedBytes, usage.limitBytes);
  const words = `${storageBytes(usage.usedBytes)} of ${storageAllowance(usage.limitBytes)}`;
  return (
    // To the account's Storage panel, where the space can be freed.
    <a href="/account#storage" className="sh-storage" data-shell-storage>
      <span className="sh-storage-words">
        <span className="sh-storage-title">Storage</span>
        <span data-home-storage>{words}</span>
      </span>
      <span aria-hidden className={`sh-storage-bar ${percent >= 90 ? 'sh-storage-bar--full' : ''}`}>
        <span style={{ width: `${String(percent)}%` }} />
      </span>
    </a>
  );
}

/* ── The phone's tab bar and its sheets ───────────────────────────────── */

function TabBar({ items, viewer, page, unread, sheet, onSheet }: {
  readonly items: readonly ShellNavItem[];
  readonly viewer: ShellViewer;
  readonly page: ShellPage;
  readonly unread: number;
  readonly sheet: 'create' | 'you' | null;
  readonly onSheet: (sheet: 'create' | 'you') => void;
}): React.JSX.Element {
  const find = (id: ShellNavId): ShellNavItem | undefined => items.find((item) => item.id === id);
  const home = find('home');
  const designs = find('designs');
  // The Inbox keeps its place signed out too, so the five never move; its page asks to sign in.
  const inbox = find('inbox') ?? { id: 'inbox' as const, label: 'Inbox', short: 'Inbox', href: '/inbox', current: page === 'inbox' };
  const youHere = page === 'account' || page === 'team' || page === 'admin';
  const tab = (item: ShellNavItem | undefined): React.JSX.Element | null => {
    if (item === undefined) return null;
    const Icon = ICON[item.id];
    return (
      <li>
        <a href={item.href} className="sh-tab" aria-current={item.current ? 'page' : undefined} data-shell-tab={item.id}>
          <span className="sh-tab-icon"><Icon size={22} />{item.id === 'inbox' && unread > 0 && <span aria-hidden className="sh-badge sh-badge--dot">{badgeFigure(unread)}</span>}</span>
          <span>{item.short}</span>
          {item.id === 'inbox' && unread > 0 && <span className="sr-only">, {unreadWords(unread)}</span>}
        </a>
      </li>
    );
  };
  return (
    <nav aria-label="Main" className="sh-tabs" data-shell-nav="tabs" data-shell-tabs-viewer={viewer.status}>
      <ul>
        {tab(home)}
        {tab(designs)}
        <li>
          <button type="button" className="sh-tab sh-tab--create" aria-haspopup="dialog" aria-expanded={sheet === 'create'} data-shell-tab="create" onClick={() => { onSheet('create'); }}>
            <span className="sh-tab-icon sh-tab-plus"><PlusIcon size={22} /></span>
            <span>Create</span>
          </button>
        </li>
        {tab(inbox)}
        <li>
          <button type="button" className={`sh-tab ${youHere ? 'sh-tab--here' : ''}`} aria-haspopup="dialog" aria-expanded={sheet === 'you'} data-shell-tab="you" onClick={() => { onSheet('you'); }}>
            <span className="sh-tab-icon"><PersonIcon size={22} /></span>
            <span>You</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}

/** A sheet from the foot of a phone's screen: a modal window, Escape or a press outside to close. */
function Sheet({ title, kind, onClose, children }: { readonly title: string; readonly kind: string; readonly onClose: () => void; readonly children: React.ReactNode }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDialogFocus(box, { onEscape: onClose });
  return (
    <div className="sh-sheet-layer" data-shell-sheet={kind}>
      <div className="sh-scrim" aria-hidden onClick={onClose} />
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={titleId} className="sh-sheet glass">
        <div className="sh-sheet-head">
          <h2 id={titleId} className="sh-sheet-title">{title}</h2>
          <button type="button" className="lp-iconbtn sh-sheet-close" aria-label="Close" data-shell-sheet-close onClick={onClose}>
            <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function YouChoices({ account, page, onClose }: { readonly account: Account | null; readonly page: ShellPage; readonly onClose: () => void }): React.JSX.Element {
  return (
    <div className="sh-you">
      {account !== null
        ? (
          <>
            <AccountIdentity account={account} onNavigate={onClose} />
            {/* The account menu's own places (D-204), Plan and billing and Pricing among them, so the two never drift apart. */}
            <div className="sh-you-places"><AccountPlaces account={account} current={PLACE[page]} phone onNavigate={onClose} /></div>
          </>
        )
        : (
          <div className="sh-you-signin">
            <p>Sign in to keep your designs safe in your account and open them on any device.</p>
            <button type="button" className="ui-btn ui-btn--primary lp-cta" data-sign-in onClick={() => { void requestSignIn({ returnTo: `${location.pathname}${location.search}` }); }}>Sign in</button>
          </div>
        )}
      {/* Plan and billing, Pricing and Help: the account menu's own list (`MorePlaces`, D-231), so the two never drift apart. */}
      {account !== null
        ? <div className="sh-you-places sh-you-more"><MorePlaces account={account} phone onNavigate={onClose} /></div>
        : (
          <ul className="sh-choices sh-choices--list sh-you-more">
            <li><a href="/pricing" data-shell-you="pricing">Pricing</a></li>
            <li><a href="/help" data-shell-you="help">Help</a></li>
          </ul>
        )}
      <nav aria-label="Legal" className="sh-you-legal">
        <h3 className="sh-you-subtitle">Legal</h3>
        <ul>
          {LEGAL_PAGES.map((legal) => <li key={legal.id}><a href={legal.path}>{legal.label}</a></li>)}
        </ul>
      </nav>
      <div className="sh-you-theme">
        <span>Theme</span>
        <ThemeButton />
      </div>
      {account !== null && <div className="sh-you-out"><SignOutRows phone /></div>}
    </div>
  );
}

/* ── The foot of every page ───────────────────────────────────────────── */

/** The legal pages and the in-development notice (D-194), small, under the page. */
function ShellFooter(): React.JSX.Element {
  return (
    <footer className="sh-footer" data-site-footer>
      <nav aria-label="Footer" data-legal-links>
        <ul>
          <li><a href="/pricing" data-shell-footer-pricing>Pricing</a></li>
          {LEGAL_PAGES.map((legal) => <li key={legal.id}><a href={legal.path}>{legal.label}</a></li>)}
        </ul>
      </nav>
      <p data-footer-notice>
        {BRAND.name} is in development. Features may change and work can be lost, so export anything you want to keep. You
        use it at your own risk, within the limits our <a href="/terms">Terms</a> set out.
      </p>
    </footer>
  );
}
