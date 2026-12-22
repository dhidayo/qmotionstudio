import { useEffect, useId, useRef, useState } from 'react';
import { BRAND } from '@/brand';
import { requestSignIn } from '@/account/signIn';
import { Footer, Header } from '@/landing/Landing';
import { PROJECT_FILE_EXTENSIONS } from '@/persist/projectFile';
import type { DesignSummary } from '@/persist/summaries';
import { MODE_LABEL } from '@/document/modeNames';
import { backUpDesigns } from '@/cloud/sync';
import type { TeamDesignSummary } from '@/cloud/teamDesigns';
import { can } from '@/orders/teamRoles';
import { messagesApi } from '@/messages/api';
import { refreshUnread } from '@/messages/unread';
import { openInbox } from '@/messages/inboxWindowState';
import type { InboxItem } from '@/messages/rules';
import '@/landing/landing.css';
import './home.css';
import { CONTINUE_LIMIT, designHref, designsToBackUp, teamAccountLook, teamDesignHref, type AccountLook, type HomeDesign } from './designs';
import { useAccountPicture } from './accountPicture';
import { forYouHref, forYouItems, forYouPlace, forYouWhat } from './forYou';
import { openDesignFile } from './openDesignFile';
import { readSharedFilter, restNotice, restingNotices, whichNotice, writeSharedFilter, type NoticeKind, type SharedFilter } from './notice';
import { ago } from './time';
import { WHERE_WORDS } from './where';
import { useHome, type HomeData, type Remote } from './useHome';

/**
 * Home, `/home` (D-213, D-216): a portal, not a dashboard. Four jobs: back
 * to recent work in one press, start something new, see what teammates
 * need, and know where each design is saved. No charts, nothing to
 * rearrange, nothing suggested, and nothing about the visit is counted or
 * sent anywhere (the privacy policy's "no analytics, advertising or
 * tracking"). It is drawn by the site's code and never loads the editor,
 * its stores or the renderer: every design opens in the studio by its
 * address.
 *
 * This device's designs show at once; the account's and the team's fill in
 * after, in space kept for them, so nothing jumps.
 */

const SHARED_LIMIT = 8;
const NOT_CONNECTED = 'These will appear when you’re connected again.';

export function HomePage(): React.JSX.Element {
  useEffect(() => { document.title = `Home · ${BRAND.name}`; }, []);
  const data = useHome();
  const now = useNow();
  const file = useDesignFile();
  const [status, setStatus] = useState('');
  const say = (words: string): void => { setStatus(''); requestAnimationFrame(() => { setStatus(words); }); };
  const empty = data.designs !== null && data.designs.length === 0 && (data.cloud.state !== 'waiting' || data.viewer.status === 'signed-out');

  return (
    <div className="lp hm" data-home-page>
      <a href="#main" className="lp-skip">Skip to content</a>
      <Header page="portal" create={<CreateMenu onOpenFile={file.pick} />} />
      <main id="main" tabIndex={-1} className="lp-wrap hm-main">
        <h1 className="sr-only">Home</h1>
        {file.input}
        <CreateBar empty={empty} onOpenFile={file.pick} busy={file.busy} />
        {file.problem !== null && <p role="alert" className="hm-problem" data-home-file-problem>{file.problem}</p>}
        <ProtectNotice data={data} say={say} />
        {!empty && <ContinueSection data={data} now={now} />}
        {data.inbox !== null && data.team !== null && <ForYouSection data={data} now={now} say={say} />}
        {data.team !== null && <SharedSection data={data} now={now} />}
        <p role="status" className="sr-only" data-home-status>{status}</p>
        <StorageLine usage={data.usage} />
      </main>
      <Footer page="portal" />
    </div>
  );
}

/* ── Small helpers ─────────────────────────────────────────────────────── */

/** The clock for "2 h ago", read in an effect and once a minute, never while drawing. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(Date.now()); }, 60_000);
    return () => { window.clearInterval(timer); };
  }, []);
  return now;
}

/** A design's picture from its summary, as an object URL for as long as the card shows. */
function usePictureUrl(picture: DesignSummary['picture'] | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (picture === undefined) { setUrl(null); return undefined; }
    const made = URL.createObjectURL(new Blob([picture.bytes], { type: picture.type }));
    setUrl(made);
    return () => { URL.revokeObjectURL(made); };
  }, [picture]);
  return url;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

/* ── Opening a design file here ────────────────────────────────────────── */

function useDesignFile(): { readonly pick: () => void; readonly busy: boolean; readonly problem: string | null; readonly input: React.JSX.Element } {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const open = (chosen: File): void => {
    setBusy(true);
    setProblem(null);
    void openDesignFile(chosen)
      .then(({ id }) => { location.assign(designHref(id)); })
      .catch((error: unknown) => {
        console.error('Could not open the design file.', error);
        setProblem(error instanceof Error && error.message !== '' ? error.message : 'Could not open that file.');
        setBusy(false);
      });
  };
  return {
    pick: () => { picker.current?.click(); },
    busy,
    problem,
    input: (
      <input
        ref={picker}
        type="file"
        hidden
        // iPhones and iPads grey out a file whose extension they do not know, so every file can be picked there; the reader refuses anything else.
        accept={isAppleTouch() ? undefined : `${PROJECT_FILE_EXTENSIONS.join(',')},application/zip`}
        aria-label="Open design file"
        data-home-file-input
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          if (chosen) open(chosen);
          event.target.value = '';
        }}
      />
    ),
  };
}

function isAppleTouch(): boolean {
  return /iP(hone|ad|od)/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/* ── Create ────────────────────────────────────────────────────────────── */

function PlusGlyph(): React.JSX.Element {
  return (
    <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/**
 * The bar's Create (D-208 revised, D-213): in place of Open Studio on Home,
 * so a new design is one press away wherever the page is scrolled. A
 * disclosure: Escape or a press elsewhere closes it, and focus goes back.
 */
function CreateMenu({ onOpenFile }: { readonly onOpenFile: () => void }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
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
    <div className="hm-create-menu">
      <button
        ref={button}
        type="button"
        className="ui-btn lp-cta lp-cta--ink"
        aria-expanded={open}
        aria-controls="hm-create-panel"
        data-home-create-button
        onClick={() => { setOpen((o) => !o); }}
      >
        <PlusGlyph />
        Create
      </button>
      <div ref={panel} id="hm-create-panel" className="hm-create-panel" hidden={!open} data-home-create-menu>
        <ul>
          <li><a href="/studio?new=image">New image</a></li>
          <li><a href="/studio?new=video">New video</a></li>
          <li>
            <button type="button" onClick={() => { setOpen(false); onOpenFile(); }}>Open design file…</button>
          </li>
        </ul>
      </div>
    </div>
  );
}

function CreateBar({ empty, onOpenFile, busy }: { readonly empty: boolean; readonly onOpenFile: () => void; readonly busy: boolean }): React.JSX.Element {
  return (
    <section className={`hm-create ${empty ? 'hm-create--first' : ''}`} aria-labelledby="hm-create-title" data-home-create>
      <h2 id="hm-create-title" className={empty ? 'hm-h2 hm-h2--first' : 'sr-only'}>{empty ? 'Create your first design' : 'Create'}</h2>
      {empty && <p className="hm-quiet">Start with an image for a post or a cover, or a video with scenes and music.</p>}
      <div className="hm-create-row">
        <a href="/studio?new=image" className="hm-create-tile" data-home-new="image">
          <span className="hm-create-shape hm-create-shape--image" aria-hidden />
          <span>New image</span>
        </a>
        <a href="/studio?new=video" className="hm-create-tile" data-home-new="video">
          <span className="hm-create-shape hm-create-shape--video" aria-hidden />
          <span>New video</span>
        </a>
        {!empty && (
          <button type="button" className="hm-create-tile hm-create-tile--quiet" onClick={onOpenFile} disabled={busy} data-home-open-file>
            <span className="hm-create-shape hm-create-shape--file" aria-hidden />
            <span>{busy ? 'Opening…' : 'Open design file…'}</span>
          </button>
        )}
      </div>
      {empty && (
        <p className="hm-quiet">
          Have a design file? <button type="button" className="hm-link" onClick={onOpenFile} disabled={busy} data-home-open-file>{busy ? 'Opening…' : 'Open design file…'}</button>
        </p>
      )}
    </section>
  );
}

/* ── Protect your work ─────────────────────────────────────────────────── */

type InstallEvent = Event & { readonly prompt: () => Promise<void>; readonly userChoice: Promise<{ readonly outcome: string }> };

/** The browser's own install offer, when it makes one; on an iPhone or iPad, a hint instead. */
function useInstall(): { readonly offer: (() => void) | null; readonly ios: boolean } {
  const [event, setEvent] = useState<InstallEvent | null>(null);
  useEffect(() => {
    const held = (e: Event): void => { e.preventDefault(); setEvent(e as InstallEvent); };
    window.addEventListener('beforeinstallprompt', held);
    return () => { window.removeEventListener('beforeinstallprompt', held); };
  }, []);
  const standalone = typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches;
  return {
    offer: event === null ? null : () => { void event.prompt().then(() => { setEvent(null); }); },
    ios: !standalone && /iP(hone|ad|od)/.test(navigator.userAgent),
  };
}

/** Whether the browser may clear what this site keeps when space runs low. */
function useMayBeCleared(): boolean {
  const [may, setMay] = useState(false);
  useEffect(() => {
    let alive = true;
    // Older browsers have no storage manager: nothing is said there.
    if (!('storage' in navigator) || typeof navigator.storage.persisted !== 'function') return undefined;
    void navigator.storage.persisted().then((kept) => { if (alive) setMay(!kept); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return may;
}

function ProtectNotice({ data, say }: { readonly data: HomeData; readonly say: (words: string) => void }): React.JSX.Element | null {
  const [resting, setResting] = useState<ReadonlySet<NoticeKind>>(() => restingNotices(Date.now()));
  const install = useInstall();
  const mayBeCleared = useMayBeCleared();
  const [backUp, setBackUp] = useState<{ readonly words: string; readonly busy: boolean } | null>(null);
  const designs = data.designs ?? [];
  const pending = data.viewer.status === 'signed-in' ? designsToBackUp(designs) : [];
  const deviceCount = designs.filter((design) => design.summary !== null).length;
  const kind = whichNotice({ status: data.viewer.status, deviceDesigns: deviceCount, toBackUp: pending.length, resting });
  // After a back-up, its result stays in view even once nothing is left to send.
  const shown = kind ?? (backUp !== null && !resting.has('back-up') ? 'back-up' : null);
  if (shown === null) return null;

  const dismiss = (): void => {
    restNotice(shown, Date.now());
    setResting(restingNotices(Date.now()));
  };
  const deviceOnly = designs.filter((design) => design.where === 'device-only').length;
  const persistLine = mayBeCleared && deviceOnly > 0
    ? <p className="hm-notice-line" data-home-persist>This browser can clear what it keeps when space runs low. Installing the app or signing in keeps your designs safer.</p>
    : null;

  if (shown === 'sign-in') {
    return (
      <section className="hm-notice" aria-labelledby="hm-notice-title" data-home-notice="sign-in">
        <div className="hm-notice-words">
          <h2 id="hm-notice-title" className="hm-notice-title">Protect your work</h2>
          <p>Your designs are saved only in this browser. Sign in to keep them safe in your account.</p>
          <p className="hm-notice-line">You can also save a design file from a design’s menu in the studio.</p>
          {persistLine}
          {install.offer === null && install.ios && (
            <p className="hm-notice-line" data-home-ios-hint>To install the app on an iPhone or iPad, press Share, then Add to Home Screen.</p>
          )}
        </div>
        <div className="hm-notice-actions">
          <button type="button" className="ui-btn ui-btn--primary lp-cta" data-home-sign-in onClick={() => { void requestSignIn({ returnTo: '/home' }); }}>Sign in</button>
          {install.offer !== null && <button type="button" className="ui-btn ui-btn--secondary lp-cta" data-home-install onClick={install.offer}>Install the app</button>}
          <button type="button" className="ui-btn ui-btn--quiet hm-dismiss" data-home-dismiss onClick={dismiss}>Not now</button>
        </div>
      </section>
    );
  }

  const run = (): void => {
    if (!navigator.onLine) {
      setBackUp({ words: 'You’re not connected. Back up now works once you’re connected again.', busy: false });
      return;
    }
    const ids = pending.map((design) => design.id);
    setBackUp({ words: `Backing up ${plural(ids.length, 'design')}…`, busy: true });
    void backUpDesigns(ids, (done, total) => {
      if (done < total) setBackUp({ words: `Backing up ${String(done + 1)} of ${String(total)}…`, busy: true });
    }).then((result) => {
      const parts: string[] = [];
      if (result.saved > 0) parts.push(`${plural(result.saved, 'design')} backed up to your account.`);
      if (result.conflicts > 0) parts.push(`${plural(result.conflicts, 'design')} had also changed on another device. Both versions are kept in the design’s version history.`);
      if (result.full > 0) parts.push(`Your account’s storage is full, so ${plural(result.full, 'design')} could not be backed up. Free some space or choose a plan with more.`);
      if (result.stopped === 'offline') parts.push('The connection dropped. Try again once you’re connected.');
      else if (result.stopped === 'signed-out') parts.push('You’re no longer signed in. Sign in, then try again.');
      else if (result.failed > 0) parts.push(`${plural(result.failed, 'design')} could not be backed up. Try again in a moment.`);
      const words = parts.join(' ');
      setBackUp({ words, busy: false });
      say(words);
      data.refresh();
    }).catch((error: unknown) => {
      // §16: said, never swallowed, and the button is free again.
      console.error('Could not back up the designs.', error);
      const words = 'Something went wrong while backing up. Your designs are still on this device. Try again in a moment.';
      setBackUp({ words, busy: false });
      say(words);
    });
  };

  return (
    <section className="hm-notice" aria-labelledby="hm-notice-title" data-home-notice="back-up">
      <div className="hm-notice-words">
        <h2 id="hm-notice-title" className="hm-notice-title">Protect your work</h2>
        {pending.length > 0 && (
          <p data-home-backup-count={pending.length}>
            {pending.length === 1
              ? '1 design is only on this device. Back it up to your account so it opens on your other devices too.'
              : `${String(pending.length)} designs are only on this device. Back them up to your account so they open on your other devices too.`}
          </p>
        )}
        {persistLine}
        <p role="status" className="hm-notice-status" data-home-backup-status>{backUp?.words ?? ''}</p>
      </div>
      <div className="hm-notice-actions">
        {pending.length > 0 && (
          <button type="button" className="ui-btn ui-btn--primary lp-cta" data-home-back-up disabled={backUp?.busy === true} onClick={run}>
            {backUp?.busy === true ? 'Backing up…' : 'Back up now'}
          </button>
        )}
        <button type="button" className="ui-btn ui-btn--quiet hm-dismiss" data-home-dismiss onClick={dismiss}>{pending.length > 0 ? 'Not now' : 'Close'}</button>
      </div>
    </section>
  );
}

/* ── Continue editing ──────────────────────────────────────────────────── */

/** A design's kind and shape: this device's summary first, else what the account says (D-221). Null when neither knows. */
type Look = { readonly mode: DesignSummary['mode']; readonly aspect: DesignSummary['aspect'] };

function lookOf(summary: DesignSummary | null, account: AccountLook | null): Look | null {
  if (summary !== null) return { mode: summary.mode, aspect: summary.aspect };
  if (account?.mode != null && account.aspect != null) return { mode: account.mode, aspect: account.aspect };
  return null;
}

/** "Video · 9:16", on the card's picture or its drawn shape. */
const lookWords = (look: Look): string => `${MODE_LABEL[look.mode]} · ${look.aspect}`;

/** The same for screen readers, said plainly: "Video, 9 by 16". */
const spokenLook = (look: Look): string => `${MODE_LABEL[look.mode]}, ${look.aspect.replace(':', ' by ')}`;

function Placeholder({ look }: { readonly look: Look | null }): React.JSX.Element {
  if (look === null) {
    return <span className="hm-placeholder" data-home-placeholder="account"><span className="hm-placeholder-word">Design</span></span>;
  }
  const [w, h] = look.aspect.split(':').map(Number) as [number, number];
  const ratio = w / h;
  return (
    <span className="hm-placeholder" data-home-placeholder={look.mode}>
      <span className="hm-placeholder-shape" style={{ aspectRatio: `${String(w)} / ${String(h)}`, width: ratio >= 1 ? '58%' : undefined, height: ratio < 1 ? '70%' : undefined }} />
      <span className="hm-placeholder-word">{lookWords(look)}</span>
    </span>
  );
}

/**
 * The card's picture: this device's own, else the account's (D-221), else
 * the design's shape drawn with its kind. The box keeps its size whichever
 * shows, so a picture arriving from the account moves nothing; with a
 * picture, a small tag in its corner still says the kind and shape.
 */
function Picture({ summary, account }: { readonly summary: DesignSummary | null; readonly account: AccountLook | null }): React.JSX.Element {
  const own = usePictureUrl(summary?.picture);
  const fromAccount = useAccountPicture(summary?.picture === undefined ? account?.picture ?? null : null);
  const url = own ?? fromAccount;
  const look = lookOf(summary, account);
  return (
    <span className="hm-thumb" aria-hidden>
      {url !== null
        ? (
          <>
            <img src={url} alt="" data-home-picture={own !== null ? 'device' : 'account'} />
            {look !== null && <span className="hm-thumb-tag" data-home-look>{lookWords(look)}</span>}
          </>
        )
        : <Placeholder look={look} />}
    </span>
  );
}

function DesignCard({ design, now, labels }: { readonly design: HomeDesign; readonly now: number; readonly labels: boolean }): React.JSX.Element {
  const meta = useId();
  const look = lookOf(design.summary, design.account);
  return (
    <li>
      <a href={designHref(design.id)} className="hm-card" aria-label={design.name} aria-describedby={meta} data-home-design={design.id}>
        <Picture summary={design.summary} account={design.account} />
        <span className="hm-card-name">{design.name}</span>
        {/* The meta row: the time and where it is saved. A short folder name joins it in the second release. */}
        <span id={meta} className="hm-card-meta">
          {look !== null && <span className="sr-only">{spokenLook(look)}.</span>}
          <span>edited {ago(design.at, now)}</span>
          {labels
            ? <span className={`hm-where hm-where--${design.where}`} data-where={design.where}>{WHERE_WORDS[design.where]}</span>
            : <span className="hm-where" aria-hidden> </span>}
        </span>
      </a>
    </li>
  );
}

function SkeletonCards({ count }: { readonly count: number }): React.JSX.Element {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <li key={i} aria-hidden className="hm-card hm-card--skeleton"><span className="hm-thumb" /><span className="hm-card-name">&nbsp;</span><span className="hm-card-meta">&nbsp;</span></li>
      ))}
    </>
  );
}

function ContinueSection({ data, now }: { readonly data: HomeData; readonly now: number }): React.JSX.Element {
  const designs = data.designs;
  const shown = (designs ?? []).slice(0, CONTINUE_LIMIT);
  const signedIn = data.viewer.status === 'signed-in';
  const waitingForAccount = signedIn && data.cloud.state === 'waiting' && shown.length < CONTINUE_LIMIT;
  const more = (designs?.length ?? 0) - shown.length;
  return (
    <section className="hm-section" aria-labelledby="hm-continue-title" data-home-continue aria-busy={designs === null || waitingForAccount}>
      <h2 id="hm-continue-title" className="hm-h2">Continue editing</h2>
      <ul className="hm-grid">
        {shown.map((design) => <DesignCard key={design.id} design={design} now={now} labels={data.viewer.status !== 'checking' || data.ownLabels} />)}
        {designs === null && <SkeletonCards count={4} />}
        {designs !== null && waitingForAccount && shown.length % 4 !== 0 && <SkeletonCards count={Math.min(4 - (shown.length % 4), CONTINUE_LIMIT - shown.length)} />}
      </ul>
      {signedIn && data.cloud.state === 'away' && <p className="hm-quiet" data-home-away="designs">Designs kept only in your account: {NOT_CONNECTED.charAt(0).toLowerCase() + NOT_CONNECTED.slice(1)}</p>}
      {more > 0 && (
        <p className="hm-quiet" data-home-more>
          {plural(more, 'more design')} {more === 1 ? 'is' : 'are'} in the studio’s list of designs. <a href="/studio" className="hm-link">Open the studio</a>
        </p>
      )}
    </section>
  );
}

/* ── For you ───────────────────────────────────────────────────────────── */

function ForYouSection({ data, now, say }: { readonly data: HomeData; readonly now: number; readonly say: (words: string) => void }): React.JSX.Element | null {
  const inbox = data.inbox as Remote<{ readonly items: readonly InboxItem[]; readonly unread: number }>;
  const team = data.team;
  if (team?.state === 'ready' && team.data.team !== null && !team.data.team.active) return null;
  const items = inbox.state === 'ready' ? forYouItems(inbox.data.items) : [];
  const unread = inbox.state === 'ready' ? inbox.data.items.filter((item) => item.unread).length : 0;
  const markRead = (item: InboxItem): void => {
    void messagesApi.readOne(item.kind, item.id).then((result) => {
      if (!result.ok) { say(result.code === 'OFFLINE' ? 'You’re not connected, so it is still unread.' : 'Could not mark it as read. Try again.'); return; }
      data.dropInboxItem(item.kind, item.id);
      say('Marked as read.');
      void refreshUnread();
    });
  };
  return (
    <section className="hm-section" aria-labelledby="hm-foryou-title" data-home-for-you aria-busy={inbox.state === 'waiting'}>
      <div className="hm-section-head">
        <h2 id="hm-foryou-title" className="hm-h2">For you</h2>
        <a
          href="/inbox?view=mentions"
          className="hm-link hm-head-link"
          data-home-inbox-link
          // In the Inbox window, at Mentions and comments (D-218); a key held opens the page.
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
            if (openInbox({ kind: 'mentions' })) event.preventDefault();
          }}
        >
          See all in Inbox ({unread})
        </a>
      </div>
      {inbox.state === 'waiting' && <div className="hm-feed-skeleton" aria-hidden />}
      {inbox.state === 'away' && <p className="hm-quiet" data-home-away="for-you">{NOT_CONNECTED}</p>}
      {inbox.state === 'failed' && <p className="hm-quiet">{inbox.message !== '' ? inbox.message : 'Could not load your mentions.'}</p>}
      {inbox.state === 'ready' && items.length === 0 && <p className="hm-quiet hm-empty" data-home-for-you-empty>When someone @mentions you, it shows up here.</p>}
      {items.length > 0 && (
        <ul className="hm-feed">
          {items.map((item) => {
            const place = forYouPlace(item);
            return (
              <li key={`${item.kind}-${item.id}`} className="hm-feed-row" data-home-for-you-item={item.kind}>
                <div className="hm-feed-words">
                  <p className="hm-feed-head">
                    <strong>{item.authorName}</strong> {forYouWhat(item)}<span aria-hidden> · </span><span className="sr-only">, </span><span className="hm-feed-place">{place}</span>
                  </p>
                  <p className="hm-feed-excerpt">{item.excerpt}</p>
                  <time className="hm-feed-time" dateTime={new Date(item.createdAt).toISOString()}>{ago(item.createdAt, now)}</time>
                </div>
                <div className="hm-feed-actions">
                  <a href={forYouHref(item)} className="ui-btn ui-btn--secondary hm-btn" aria-label={`Open ${place}, from ${item.authorName}`} data-home-open-item>Open</a>
                  <button type="button" className="ui-btn ui-btn--quiet hm-btn" aria-label={`Mark as read: ${item.authorName} in ${place}`} data-home-mark-read onClick={() => { markRead(item); }}>Mark as read</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* ── Shared with your team ─────────────────────────────────────────────── */

function TeamCard({ design, now, mine, viewer, summary }: {
  readonly design: TeamDesignSummary;
  readonly now: number;
  readonly mine: boolean;
  readonly viewer: boolean;
  readonly summary: DesignSummary | null;
}): React.JSX.Element {
  const meta = useId();
  const unread = design.unread;
  const account = teamAccountLook(design);
  const look = lookOf(summary, account);
  return (
    <li>
      <a href={teamDesignHref(design.ownerId, design.projectId)} className="hm-card" aria-label={design.name} aria-describedby={meta} data-home-team-design={`${design.ownerId}.${design.projectId}`}>
        <Picture summary={summary} account={account} />
        <span className="hm-card-name">
          {unread > 0 && <span className="hm-dot" aria-hidden data-home-unread-dot />}
          {design.name}
        </span>
        <span id={meta} className="hm-card-meta">
          {look !== null && <span className="sr-only">{spokenLook(look)}.</span>}
          <span>Shared by {mine ? 'you' : design.ownerName}</span>
          <span>updated {ago(design.updatedAt, now)}</span>
          {design.openThreads > 0 && <span>{plural(design.openThreads, 'open thread')}</span>}
          {unread > 0 && <span className="sr-only">{plural(unread, 'new comment')}</span>}
          {viewer && <span className="hm-where">View and comment</span>}
        </span>
      </a>
    </li>
  );
}

function SharedSection({ data, now }: { readonly data: HomeData; readonly now: number }): React.JSX.Element {
  const [filter, setFilter] = useState<SharedFilter>(readSharedFilter);
  const choose = (next: SharedFilter): void => { setFilter(next); writeSharedFilter(next); };
  const team = data.team;
  const me = data.viewer.status === 'signed-in' ? data.viewer.account.id : null;
  const answer = team?.state === 'ready' ? team.data : null;
  const role = answer?.team?.role ?? null;
  const ended = answer?.team !== null && answer?.team !== undefined && !answer.team.active;
  const all = [...(answer?.designs ?? [])].sort((a, b) => b.updatedAt - a.updatedAt);
  const shown = (filter === 'me' ? all.filter((d) => d.ownerId === me) : all).slice(0, SHARED_LIMIT);
  return (
    <section className="hm-section" aria-labelledby="hm-shared-title" data-home-shared aria-busy={team?.state === 'waiting'}>
      <div className="hm-section-head">
        <h2 id="hm-shared-title" className="hm-h2">Shared with your team</h2>
        <div className="hm-switch" role="group" aria-label="Shared by">
          {(['everyone', 'me'] as const).map((value) => (
            <button key={value} type="button" aria-pressed={filter === value} data-home-shared-filter={value} onClick={() => { choose(value); }}>
              {value === 'everyone' ? 'By everyone' : 'By me'}
            </button>
          ))}
        </div>
        {role !== null && can(role, 'invite') && !ended && <a href="/team/invitations" className="hm-link hm-head-link" data-home-invite>Invite people</a>}
      </div>
      {ended && <p className="hm-quiet" data-home-team-ended>Your team’s licence has ended, so team designs are read-only. You can still open them.</p>}
      {team?.state === 'away' && <p className="hm-quiet" data-home-away="shared">{NOT_CONNECTED}</p>}
      {team?.state === 'failed' && <p className="hm-quiet">{team.message !== '' ? team.message : 'Could not load your team’s designs.'}</p>}
      {team?.state === 'waiting' && <ul className="hm-grid"><SkeletonCards count={4} /></ul>}
      {answer !== null && shown.length === 0 && (
        <p className="hm-quiet hm-empty" data-home-shared-empty>
          {filter === 'me' && all.length > 0 ? 'You have not shared a design yet. Share one from its menu in the studio.' : 'Designs your team shares appear here. Share one from its menu in the studio.'}
        </p>
      )}
      {shown.length > 0 && (
        <ul className="hm-grid">
          {shown.map((design) => (
            <TeamCard
              key={`${design.ownerId}.${design.projectId}`}
              design={design}
              now={now}
              mine={design.ownerId === me}
              viewer={role === 'viewer'}
              summary={data.deviceById.get(design.projectId) ?? null}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/* ── Storage ───────────────────────────────────────────────────────────── */

function bytes(n: number): string {
  if (n < 1024 * 1024) return `${String(Math.max(1, Math.round(n / 1024)))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function allowance(n: number): string {
  const gb = n / 1_000_000_000;
  return gb >= 1 ? `${String(Math.round(gb * 10) / 10)} GB` : `${String(Math.round(n / 1_000_000))} MB`;
}

function StorageLine({ usage }: { readonly usage: HomeData['usage'] }): React.JSX.Element | null {
  if (usage === null) return null;
  return (
    <p className="hm-storage" data-home-storage>
      {usage.state === 'ready' ? `Stored in your account: ${bytes(usage.data.usedBytes)} of ${allowance(usage.data.limitBytes)}` : '\u00a0'}
    </p>
  );
}
