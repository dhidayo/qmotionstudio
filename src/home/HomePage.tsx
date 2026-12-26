import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { BRAND } from '@/brand';
import { requestSignIn } from '@/account/signIn';
import { firstName } from '@/account/identity';
import type { DesignSummary } from '@/persist/summaries';
import { MODE_LABEL } from '@/document/modeNames';
import { backUpDesigns } from '@/cloud/sync';
import type { TeamDesignSummary } from '@/cloud/teamDesigns';
import { can } from '@/orders/teamRoles';
import { messagesApi } from '@/messages/api';
import { refreshUnread } from '@/messages/unread';
import { openInbox } from '@/messages/inboxWindowState';
import { FindHelp } from '@/library/FindHelp';
import { useDeviceStars } from '@/library/stars';
import type { InboxItem } from '@/messages/rules';
import { AppShell, useShell } from '@/shell/AppShell';
import { FileIcon, ImageIcon, VideoIcon } from '@/shell/icons';
import './home.css';
import { designHref, designsToBackUp, teamAccountLook, teamDesignHref, type AccountLook, type HomeDesign } from './designs';
import { CHIP_LABEL, EMPTY, RECENT_LIMIT, chipsFor, designsLink, forYouStrip, greeting, recentItems, type RecentChip, type RecentItem } from './dashboard';
import { useAccountPicture } from './accountPicture';
import { forYouHref, forYouItems, forYouPlace, forYouWhat } from './forYou';
import { restNotice, restingNotices, whichNotice, type NoticeKind } from './notice';
import { StorageRiskNotice } from './StorageRiskNotice';
import { ago } from './time';
import { WHERE_WORDS } from './where';
import { useHome, type HomeData, type Remote } from './useHome';
import { DesignMenu } from './DesignMenu';
import { HomeDescribe } from './HomeDescribe';
import { moveToBin, restoreFromBin } from '@/library/binActions';

/**
 * Home, `/home` (D-213, D-216, D-229): a dashboard inside the app shell, with
 * everything that matters above the fold of a laptop. A greeting and three
 * Create tiles (with, while AI is on, a "What do you want to make?" box above
 * them, D-241); then two columns: "Recent designs" with filter chips on the
 * left, and on the right what teammates need ("For you") and, on a Team plan,
 * a short list of what is shared with the team. A first-time person sees the
 * tiles and a short welcome, not empty sections.
 *
 * Nothing about the visit is counted or sent anywhere (the privacy policy's
 * "no analytics, advertising or tracking"). It is drawn by the site's code and
 * never loads the editor: every design opens in the studio by its address.
 * This device's designs show at once; the account's and the team's fill in
 * after, in space kept for them, so nothing jumps.
 */

const SHARED_LIMIT = 3;
const NOT_CONNECTED = 'These will appear when you’re connected again.';

export function HomePage(): React.JSX.Element {
  useEffect(() => { document.title = `Home · ${BRAND.name}`; }, []);
  const data = useHome();
  return (
    <AppShell page="home" usage={data.usage}>
      <Dashboard data={data} />
    </AppShell>
  );
}

function Dashboard({ data }: { readonly data: HomeData }): React.JSX.Element {
  const now = useNow();
  const [status, setStatus] = useState('');
  const say = (words: string): void => { setStatus(''); requestAnimationFrame(() => { setStatus(words); }); };
  const first = data.viewer.status === 'signed-in' ? firstName(data.viewer.account.name) : '';
  const empty = data.designs !== null && data.designs.length === 0 && (data.cloud.state !== 'waiting' || data.viewer.status === 'signed-out');
  const onTeam = data.team !== null;
  const inbox = data.inbox?.state === 'ready' ? data.inbox.data.items : null;
  const strip = inbox === null ? null : forYouStrip(forYouItems(inbox));
  const side = data.inbox !== null && data.team !== null;

  return (
    <div className={`hm dash ${side ? 'dash--side' : ''}`} data-home-page>
      <h1 className="sr-only">Home</h1>
      <p className="dash-hello" data-home-greeting>{greeting(new Date(now).getHours(), first)}</p>
      {strip !== null && (
        <a href="/inbox?view=mentions" className="dash-strip" data-home-strip>
          <span className="dash-strip-dot" aria-hidden />
          {strip}
          <span aria-hidden className="dash-strip-go">›</span>
        </a>
      )}
      {/* A plan that has lapsed, or ends within a week, and designs that would not fit in Free (D-223). */}
      <StorageRiskNotice signedIn={data.viewer.status === 'signed-in'} />
      <ProtectNotice data={data} say={say} />
      <div className="dash-start">
        {/* "What do you want to make?" (D-241): only while signed in and AI is on. */}
        <HomeDescribe signedIn={data.viewer.status === 'signed-in'} />
        {empty && (
          <div className="dash-welcome" data-home-welcome>
            <h2 className="hm-h2">Create your first design</h2>
            <p className="hm-quiet">Start with an image for a post or a cover, or a video with scenes and music. Your designs will appear here.</p>
          </div>
        )}
        <CreateTiles />
      </div>
      {/* "Can't find a design?" (D-223), when Home has none to show. */}
      {empty && data.viewer.status !== 'checking' && <FindHelp place="home" />}
      <div className="dash-cols">
        {!empty && <RecentSection data={data} now={now} onTeam={onTeam} />}
        {side && (
          <div className="dash-side">
            <ForYouSection data={data} now={now} say={say} hideWhenEmpty={empty} />
            {!empty && <SharedSection data={data} now={now} />}
          </div>
        )}
      </div>
      <p role="status" className="sr-only" data-home-status>{status}</p>
    </div>
  );
}

/* ── Small helpers ─────────────────────────────────────────────────────── */

/** The clock for "2 h ago" and the greeting, read in an effect and once a minute, never while drawing. */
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

/* ── Create ────────────────────────────────────────────────────────────── */

function CreateTiles(): React.JSX.Element {
  const shell = useShell();
  return (
    <section className="dash-create" aria-labelledby="hm-create-title" data-home-create>
      <h2 id="hm-create-title" className="sr-only">Create</h2>
      <ul className="dash-tiles">
        <li>
          <a href="/studio?new=video" className="dash-tile" data-home-new="video">
            <span className="dash-tile-icon"><VideoIcon size={22} /></span>
            <span className="dash-tile-words"><span className="dash-tile-name">New video</span><span className="dash-tile-hint">Scenes, motion and music</span></span>
          </a>
        </li>
        <li>
          <a href="/studio?new=image" className="dash-tile" data-home-new="image">
            <span className="dash-tile-icon"><ImageIcon size={22} /></span>
            <span className="dash-tile-words"><span className="dash-tile-name">New image</span><span className="dash-tile-hint">A post, a cover or a story</span></span>
          </a>
        </li>
        <li>
          <button type="button" className="dash-tile dash-tile--quiet" onClick={shell.openFile} disabled={shell.fileBusy} data-home-open-file>
            <span className="dash-tile-icon"><FileIcon size={22} /></span>
            <span className="dash-tile-words"><span className="dash-tile-name">{shell.fileBusy ? 'Opening…' : 'Open a file'}</span><span className="dash-tile-hint">A design file you saved</span></span>
          </button>
        </li>
      </ul>
    </section>
  );
}

/* ── Protect your work: a slim banner ─────────────────────────────────── */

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

/**
 * Shown only when designs are on this device alone (signed out) or not
 * backed up (signed in), and put away for seven days with Not now (D-216).
 */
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
    ? <span className="dash-notice-line" data-home-persist> This browser can clear what it keeps when space runs low.</span>
    : null;

  if (shown === 'sign-in') {
    return (
      <section className="dash-notice" aria-labelledby="hm-notice-title" data-home-notice="sign-in">
        <h2 id="hm-notice-title" className="sr-only">Protect your work</h2>
        <p className="dash-notice-words">
          <strong>Your designs are saved only in this browser.</strong> Sign in to keep them safe in your account.
          {persistLine}
          {install.offer === null && install.ios && <span className="dash-notice-line" data-home-ios-hint> To install the app, press Share, then Add to Home Screen.</span>}
        </p>
        <div className="dash-notice-actions">
          <button type="button" className="ui-btn ui-btn--primary dash-btn" data-home-sign-in onClick={() => { void requestSignIn({ returnTo: '/home' }); }}>Sign in</button>
          {install.offer !== null && <button type="button" className="ui-btn ui-btn--secondary dash-btn" data-home-install onClick={install.offer}>Install the app</button>}
          <button type="button" className="ui-btn ui-btn--quiet dash-btn" data-home-dismiss onClick={dismiss}>Not now</button>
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
    <section className="dash-notice" aria-labelledby="hm-notice-title" data-home-notice="back-up">
      <h2 id="hm-notice-title" className="sr-only">Protect your work</h2>
      <p className="dash-notice-words">
        {pending.length > 0 && (
          <strong data-home-backup-count={pending.length}>
            {pending.length === 1 ? '1 design is only on this device.' : `${String(pending.length)} designs are only on this device.`}
          </strong>
        )}
        {pending.length > 0 && ' Back up to open them on your other devices too.'}
        {persistLine}
        <span role="status" className="dash-notice-status" data-home-backup-status>{backUp?.words ?? ''}</span>
      </p>
      <div className="dash-notice-actions">
        {pending.length > 0 && (
          <button type="button" className="ui-btn ui-btn--primary dash-btn" data-home-back-up disabled={backUp?.busy === true} onClick={run}>
            {backUp?.busy === true ? 'Backing up…' : 'Back up now'}
          </button>
        )}
        <button type="button" className="ui-btn ui-btn--quiet dash-btn" data-home-dismiss onClick={dismiss}>{pending.length > 0 ? 'Not now' : 'Close'}</button>
      </div>
    </section>
  );
}

/* ── Recent designs ────────────────────────────────────────────────────── */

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
      <span className="hm-placeholder-shape" style={{ aspectRatio: `${String(w)} / ${String(h)}`, width: ratio >= 1 ? '46%' : undefined, height: ratio < 1 ? '58%' : undefined }} />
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
            <img loading="lazy" decoding="async" src={url} alt="" data-home-picture={own !== null ? 'device' : 'account'} />
            {look !== null && <span className="hm-thumb-tag" data-home-look>{lookWords(look)}</span>}
          </>
        )
        : <Placeholder look={look} />}
    </span>
  );
}

/*
 * A card's name is its visible words, the design's name first, then the time
 * and where it is saved (WCAG 2.5.3): no aria-label that says less than it shows.
 */
function DesignCard({ design, now, labels, onBin }: {
  readonly design: HomeDesign;
  readonly now: number;
  readonly labels: boolean;
  readonly onBin: (design: HomeDesign) => Promise<void>;
}): React.JSX.Element {
  const look = lookOf(design.summary, design.account);
  const spoken = useId();
  return (
    <li className="dash-item">
      {/* The kind and shape in words (D-221) describe the card; its name stays its visible words (D-229). */}
      <a href={designHref(design.id)} className="hm-card" aria-describedby={look !== null ? spoken : undefined} data-home-design={design.id}>
        <Picture summary={design.summary} account={design.account} />
        <span className="hm-card-name">{design.name}</span>
        {look !== null && <span id={spoken} hidden>{spokenLook(look)}.</span>}
        <span className="hm-card-meta">
          <span>edited {ago(design.at, now)}</span>
          {labels && <span className={`hm-where hm-where--${design.where}`} data-where={design.where}>{WHERE_WORDS[design.where]}</span>}
        </span>
      </a>
      <DesignMenu name={design.name} href={designHref(design.id)} onBin={() => onBin(design)} />
    </li>
  );
}

function TeamCard({ design, now, mine, viewer, summary }: {
  readonly design: TeamDesignSummary;
  readonly now: number;
  readonly mine: boolean;
  readonly viewer: boolean;
  readonly summary: DesignSummary | null;
}): React.JSX.Element {
  const unread = design.unread;
  const account = teamAccountLook(design);
  const look = lookOf(summary, account);
  const spoken = useId();
  return (
    <li>
      <a href={teamDesignHref(design.ownerId, design.projectId)} className="hm-card" aria-describedby={look !== null ? spoken : undefined} data-home-team-design={`${design.ownerId}.${design.projectId}`}>
        <Picture summary={summary} account={account} />
        <span className="hm-card-name">
          {unread > 0 && <span className="hm-dot" aria-hidden data-home-unread-dot />}
          {design.name}
        </span>
        {look !== null && <span id={spoken} hidden>{spokenLook(look)}.</span>}
        <span className="hm-card-meta">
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

function SkeletonCards({ count }: { readonly count: number }): React.JSX.Element {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <li key={i} aria-hidden className="hm-card hm-card--skeleton"><span className="hm-thumb" /><span className="hm-card-name">&nbsp;</span><span className="hm-card-meta">&nbsp;</span></li>
      ))}
    </>
  );
}

function RecentSection({ data, now, onTeam }: { readonly data: HomeData; readonly now: number; readonly onTeam: boolean }): React.JSX.Element {
  const [chip, setChip] = useState<RecentChip>('all');
  const [notice, setNotice] = useState<Notice | null>(null);
  const onBin = useBinFromHome(data.refresh, setNotice);
  const closeNotice = useCallback(() => { setNotice(null); }, []);
  const chips = chipsFor(onTeam);
  const designs = data.designs;
  const team = data.team?.state === 'ready' ? data.team.data.designs : [];
  const deviceStars = useDeviceStars();
  const cloudList = data.cloud.state === 'ready' ? data.cloud.data : null;
  const starred = useMemo(() => new Set([
    ...deviceStars.keys(),
    ...(cloudList ?? []).filter((entry) => (entry.starredAt ?? null) !== null).map((entry) => entry.id),
  ]), [deviceStars, cloudList]);
  const items = recentItems(chip, designs ?? [], team, RECENT_LIMIT, starred);
  const signedIn = data.viewer.status === 'signed-in';
  const me = signedIn ? data.viewer.account.id : null;
  const role = data.team?.state === 'ready' ? data.team.data.team?.role ?? null : null;
  const waiting = chip === 'shared'
    ? data.team?.state === 'waiting'
    : designs === null || (signedIn && data.cloud.state === 'waiting' && items.length < RECENT_LIMIT);
  const labels = data.viewer.status !== 'checking' || data.ownLabels;
  const empty = EMPTY[chip];

  return (
    <section className="dash-recent" aria-labelledby="hm-recent-title" data-home-continue aria-busy={waiting}>
      <div className="dash-head">
        <h2 id="hm-recent-title" className="hm-h2">Recent designs</h2>
        <div className="dash-chips" role="group" aria-label="Show" data-home-chips>
          {chips.map((value) => (
            <button key={value} type="button" className="dash-chip" aria-pressed={chip === value} data-home-chip={value} onClick={() => { setChip(value); }}>
              {CHIP_LABEL[value]}
            </button>
          ))}
        </div>
      </div>
      {items.length > 0 || waiting ? (
        <ul className="hm-grid dash-grid">
          {items.map((item: RecentItem) => (item.kind === 'own'
            ? <DesignCard key={item.design.id} design={item.design} now={now} labels={labels} onBin={onBin} />
            : (
              <TeamCard
                key={`${item.design.ownerId}.${item.design.projectId}`}
                design={item.design}
                now={now}
                mine={item.design.ownerId === me}
                viewer={role === 'viewer'}
                summary={data.deviceById.get(item.design.projectId) ?? null}
              />
            )))}
          {waiting && items.length < RECENT_LIMIT && <SkeletonCards count={Math.min(4 - (items.length % 4), RECENT_LIMIT - items.length)} />}
        </ul>
      ) : (
        <div className="dash-empty" data-home-chip-empty={chip}>
          <p className="hm-quiet">{empty.words}</p>
          <a href={empty.href} className="ui-btn ui-btn--secondary dash-btn" data-home-chip-action>{empty.action}</a>
        </div>
      )}
      {signedIn && chip !== 'shared' && data.cloud.state === 'away' && <p className="hm-quiet" data-home-away="designs">Designs kept only in your account: {NOT_CONNECTED.charAt(0).toLowerCase() + NOT_CONNECTED.slice(1)}</p>}
      <a href={designsLink(chip)} className="hm-link dash-see-all" data-home-see-all>See all in Designs</a>
      {notice !== null && <BinNotice notice={notice} onClose={closeNotice} />}
    </section>
  );
}

/* ── Moving a design to the Bin from Home (D-234) ──────────────────────── */

type Notice = { readonly words: string; readonly action?: { readonly label: string; readonly run: () => void } };

/**
 * Into the Bin, never deleted from here (D-220), as from the Designs page:
 * Undo puts it back, and the Bin keeps it for 30 days.
 */
function useBinFromHome(refresh: () => void, notify: (notice: Notice) => void): (design: HomeDesign) => Promise<void> {
  return useCallback(async (design: HomeDesign): Promise<void> => {
    try {
      const result = await moveToBin(design);
      if (!result.ok) { notify({ words: result.message }); return; }
      const undo = async (): Promise<void> => {
        const back = await restoreFromBin(design.id);
        notify({ words: back.ok ? `“${design.name}” is back.` : back.message });
        refresh();
      };
      notify({
        words: `Moved “${design.name}” to the Bin.${result.unshared === true ? ' It is no longer shared with your team.' : ''}`,
        action: { label: 'Undo', run: () => { void undo(); } },
      });
    } catch (error: unknown) {
      console.error('Could not move the design to the Bin.', error);
      notify({ words: 'Could not move that design to the Bin. Try again.' });
    }
    refresh();
  }, [refresh, notify]);
}

/** A short note at the foot of the screen, read out as it appears; it goes after a while, or when closed. */
function BinNotice({ notice, onClose }: { readonly notice: Notice; readonly onClose: () => void }): React.JSX.Element {
  useEffect(() => {
    const timer = setTimeout(onClose, 8000);
    return () => { clearTimeout(timer); };
  }, [notice, onClose]);
  return (
    <div className="ui-toast dash-toast" role="status" data-home-bin-notice>
      <span>{notice.words}</span>
      {notice.action !== undefined && (
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" data-home-bin-undo onClick={() => { const run = notice.action?.run; onClose(); run?.(); }}>
          {notice.action.label}
        </button>
      )}
      <button type="button" className="ui-btn ui-btn--quiet ui-btn--sm" aria-label="Close" onClick={onClose}>✕</button>
    </div>
  );
}

/* ── For you ───────────────────────────────────────────────────────────── */

function ForYouSection({ data, now, say, hideWhenEmpty }: { readonly data: HomeData; readonly now: number; readonly say: (words: string) => void; readonly hideWhenEmpty: boolean }): React.JSX.Element | null {
  const inbox = data.inbox as Remote<{ readonly items: readonly InboxItem[]; readonly unread: number }>;
  const team = data.team;
  if (team?.state === 'ready' && team.data.team !== null && !team.data.team.active) return null;
  const items = inbox.state === 'ready' ? forYouItems(inbox.data.items) : [];
  if (hideWhenEmpty && items.length === 0) return null;
  const markRead = (item: InboxItem): void => {
    // Read at once; refused, it is unread again with the reason.
    data.dropInboxItem(item.kind, item.id);
    say('Marked as read.');
    void messagesApi.readOne(item.kind, item.id).then((result) => {
      if (!result.ok) {
        data.keepInboxItem(item.kind, item.id);
        say(result.code === 'OFFLINE' ? 'You’re not connected, so it is still unread.' : 'Could not mark it as read. Try again.');
        return;
      }
      void refreshUnread();
    });
  };
  return (
    <section className="dash-panel" aria-labelledby="hm-foryou-title" data-home-for-you aria-busy={inbox.state === 'waiting'}>
      <h2 id="hm-foryou-title" className="dash-panel-title">For you</h2>
      {inbox.state === 'waiting' && <div className="hm-feed-skeleton" aria-hidden />}
      {inbox.state === 'away' && <p className="hm-quiet" data-home-away="for-you">{NOT_CONNECTED}</p>}
      {inbox.state === 'failed' && <p className="hm-quiet">{inbox.message !== '' ? inbox.message : 'Could not load your mentions.'}</p>}
      {inbox.state === 'ready' && items.length === 0 && <p className="hm-quiet" data-home-for-you-empty>You’re all caught up. When someone @mentions you, it shows up here.</p>}
      {items.length > 0 && (
        <ul className="dash-feed">
          {items.map((item) => {
            const place = forYouPlace(item);
            return (
              <li key={`${item.kind}-${item.id}`} className="dash-feed-row" data-home-for-you-item={item.kind}>
                <a href={forYouHref(item)} className="dash-feed-link" data-home-open-item>
                  <span className="dash-feed-head"><strong>{item.authorName}</strong> {forYouWhat(item)}<span aria-hidden> · </span><span className="sr-only">, </span><span className="hm-feed-place">{place}</span></span>
                  <span className="dash-feed-excerpt">{item.excerpt}</span>
                  <time className="hm-feed-time" dateTime={new Date(item.createdAt).toISOString()}>{ago(item.createdAt, now)}</time>
                </a>
                <button type="button" className="dash-feed-read" aria-label={`Mark as read: ${item.authorName} in ${place}`} title="Mark as read" data-home-mark-read onClick={() => { markRead(item); }}>
                  <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <a
        href="/inbox?view=mentions"
        className="hm-link dash-panel-link"
        data-home-inbox-link
        // In the Inbox window, at Mentions and comments (D-218); a key held opens the page.
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          if (openInbox({ kind: 'mentions' })) event.preventDefault();
        }}
      >
        Open Inbox
      </a>
    </section>
  );
}

/* ── Shared with your team: a short list ──────────────────────────────── */

function SharedSection({ data, now }: { readonly data: HomeData; readonly now: number }): React.JSX.Element {
  const team = data.team;
  const me = data.viewer.status === 'signed-in' ? data.viewer.account.id : null;
  const answer = team?.state === 'ready' ? team.data : null;
  const role = answer?.team?.role ?? null;
  const ended = answer?.team !== null && answer?.team !== undefined && !answer.team.active;
  const shown = [...(answer?.designs ?? [])].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, SHARED_LIMIT);
  return (
    <section className="dash-panel" aria-labelledby="hm-shared-title" data-home-shared aria-busy={team?.state === 'waiting'}>
      <h2 id="hm-shared-title" className="dash-panel-title">Shared with your team</h2>
      {ended && <p className="hm-quiet" data-home-team-ended>Your team’s licence has ended, so team designs are read-only. You can still open them.</p>}
      {team?.state === 'away' && <p className="hm-quiet" data-home-away="shared">{NOT_CONNECTED}</p>}
      {team?.state === 'failed' && <p className="hm-quiet">{team.message !== '' ? team.message : 'Could not load your team’s designs.'}</p>}
      {team?.state === 'waiting' && <div className="hm-feed-skeleton hm-feed-skeleton--short" aria-hidden />}
      {answer !== null && shown.length === 0 && <p className="hm-quiet" data-home-shared-empty>Designs your team shares appear here. Share one from its menu in the studio.</p>}
      {shown.length > 0 && (
        <ul className="dash-feed">
          {shown.map((design) => (
            <li key={`${design.ownerId}.${design.projectId}`} className="dash-feed-row">
              <a href={teamDesignHref(design.ownerId, design.projectId)} className="dash-feed-link" data-home-shared-item={`${design.ownerId}.${design.projectId}`}>
                <span className="dash-feed-head">
                  {design.unread > 0 && <span className="hm-dot" aria-hidden />}
                  <strong>{design.name}</strong>
                </span>
                <span className="dash-feed-excerpt">Shared by {design.ownerId === me ? 'you' : design.ownerName} · updated {ago(design.updatedAt, now)}</span>
                {design.unread > 0 && <span className="sr-only">{plural(design.unread, 'new comment')}</span>}
              </a>
            </li>
          ))}
        </ul>
      )}
      <div className="dash-panel-links">
        <a href="/designs?view=shared" className="hm-link dash-panel-link" data-home-shared-all>See all shared</a>
        {role !== null && can(role, 'invite') && !ended && <a href="/team/invitations" className="hm-link dash-panel-link" data-home-invite>Invite people</a>}
      </div>
    </section>
  );
}
