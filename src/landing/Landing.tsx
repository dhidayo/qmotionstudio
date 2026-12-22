import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TIER_SWITCHABLE, getLimits } from '@/entitlements';
import { DEFAULT_CATALOGUE, formatStorage } from '@/plans/catalogue';
import { formatMoney } from '@/plans/currency';
import { openStudio, prefetchStudio, signInAndOpenStudio, whenSettled } from './enter';
import type { HeroPlayer } from './lazy';
import type * as Lazy from './lazy';
import type { ShowcaseCard, ShowcaseFilter } from './lazy';
import { HERO_DESIGNS, heroPhotoUrl } from './heroDesigns';
import { Mark, ThemeButton } from './chrome';
import { SiteFooter } from '@/legal/SiteFooter';
import './landing.css';
import { BRAND } from '@/brand';
import { SiteAccountMenu } from '@/account/AccountMenu';
import { markHomeWanted } from '@/account/home';
import { brandLink } from './brandLink';
import { HELP_PATH } from './sitePlaces';
import { useAccount, wasSignedIn } from '@/account/account';
import { requestSignIn } from '@/account/signIn';
import { effectivePlan } from '@/entitlements/plan';
import { siteNavItems, type NavViewer, type SiteNavItem, type SitePage } from './siteNav';
import { useDeviceHasDesigns } from '@/home/deviceHasDesigns';

/**
 * The landing page (D-175), in Soft editorial · Clay at full warmth (D-174).
 *
 * The owner: "This app should normally have a landing page which will market
 * the app … I should be able to click on Open Studio, or some CTA on the
 * header section to begin design." It is for the person deciding whether to
 * make something here, and it shows rather than lists: the hero is the app's
 * own renderer playing two real designs, and every design on the page opens
 * in the studio. Every sentence is something the product does today; what is
 * coming says so. Privacy is said as how it works today, not as a promise,
 * because accounts and shared storage are planned (D-174).
 *
 * Built for the phones it will be read on: no animation library, the stills
 * first and the moving picture once the page is up, the library's table only
 * as the designs come near, and every motion still for "reduce motion".
 */

/** `?v=` is THUMBS_REVISION (templates/manifest.ts), written out so the page's first chunk does not load the manifest. */
const THUMB = (id: string, aspect: string): string => `/thumbs/${id}.${aspect.replace(':', 'x')}.webp?v=7`;

export function Landing(): React.JSX.Element {
  // The studio's code, fetched once this page is drawn and settled, so Open Studio opens at once.
  useEffect(() => prefetchStudio(), []);
  return (
    <div className="lp">
      <a href="#main" className="lp-skip">Skip to content</a>
      <Header />
      <main id="main" tabIndex={-1}>
        <Hero />
        <HowItWorks />
        <Showcase />
        <Modes />
        <Features />
        <Today />
        <Pricing />
        <LastCall />
      </main>
      <Footer />
    </div>
  );
}

/* ── Small shared pieces ─────────────────────────────────────────────────── */

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const changed = (): void => { setReduced(query.matches); };
    query.addEventListener('change', changed);
    return () => { query.removeEventListener('change', changed); };
  }, []);
  return reduced;
}

/** Whether the element is on screen, for starting and stopping what moves. */
function useOnScreen<T extends Element>(margin = '0px'): [React.RefObject<T>, boolean] {
  const ref = useRef<T>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver !== 'function') { setOn(true); return undefined; }
    const observer = new IntersectionObserver(([entry]) => { setOn(entry?.isIntersecting === true); }, { rootMargin: margin });
    observer.observe(el);
    return () => { observer.disconnect(); };
  }, [margin]);
  return [ref, on];
}

/**
 * A section rises into place the first time it comes on screen: the order
 * the page is read in, said once. With an observer, not a scroll listener,
 * and not at all under reduced motion (landing.css).
 */
export function Reveal({ children, className = '', as = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'li' }): React.JSX.Element {
  const ref = useRef<HTMLDivElement & HTMLLIElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver !== 'function') { setShown(true); return undefined; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting !== true) return;
      setShown(true);
      observer.disconnect();
    }, { rootMargin: '0px 0px -10% 0px', threshold: 0.12 });
    observer.observe(el);
    return () => { observer.disconnect(); };
  }, []);
  const Tag = as;
  return <Tag ref={ref} className={`lp-reveal ${shown ? 'is-in' : ''} ${className}`}>{children}</Tag>;
}

export function Arrow(): React.JSX.Element {
  return (
    <svg aria-hidden width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className="lp-arrow">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

/** Open Studio: in the header, the hero and the last call alike. It does not sign in (D-177). */
export function OpenStudio({ tone = 'accent', className = '' }: { tone?: 'accent' | 'ink'; className?: string }): React.JSX.Element {
  return (
    <button
      type="button"
      data-open-studio
      onClick={() => { openStudio(); }}
      className={`ui-btn lp-cta ${tone === 'ink' ? 'lp-cta--ink' : 'ui-btn--primary'} ${className}`}
    >
      Open Studio
      {tone === 'accent' && <Arrow />}
    </button>
  );
}

/* ── Header ──────────────────────────────────────────────────────────────── */

/**
 * Which page of the site is open: the landing page itself, or one of its
 * other pages (D-188: /pricing, /order), where the landing page's sections
 * are links back to it rather than to places on this page.
 */
export type { SitePage } from './siteNav';

/** Who is looking, for the bar's links (D-208): signed out, on the way, or signed in with a plan. */
function useNavViewer(): NavViewer {
  const state = useAccount();
  if (state.status === 'checking') return wasSignedIn() ? { status: 'pending' } : { status: 'signed-out' };
  if (state.status !== 'signed-in') return { status: 'signed-out' };
  const account = state.account;
  // The plan paid for, not a trial's Pro: someone on a trial is still offered the plans.
  return { status: 'signed-in', plan: effectivePlan(account.plan, account.planEndsAt, Date.now()) };
}

/** A link in the bar or the phone's menu: a place on the home page remembers the home page was wanted (src/account/home.ts). */
function NavLink({ item, onFollow }: { item: SiteNavItem; onFollow?: () => void }): React.JSX.Element {
  return (
    <a
      href={item.href}
      aria-current={item.current === true ? 'page' : undefined}
      data-site-nav={item.id}
      onClick={() => { if (item.toHome === true) markHomeWanted(); onFollow?.(); }}
    >
      {item.label}
    </a>
  );
}

/**
 * The bar's links on a phone (D-208): the wide bar's links, which a phone has
 * no room for, under one button. A disclosure: the button says whether it is
 * open, Escape or a press elsewhere closes it, and focus goes back to the
 * button. Following a link closes it.
 */
function PhoneMenu({ items }: { items: readonly SiteNavItem[] }): React.JSX.Element | null {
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
  if (items.length === 0) return null;
  return (
    <div className="lp-phone-menu">
      <button
        ref={button}
        type="button"
        className="lp-iconbtn"
        aria-expanded={open}
        aria-controls="lp-phone-menu"
        aria-label="Menu"
        data-site-menu-button
        onClick={() => { setOpen((o) => !o); }}
      >
        <svg aria-hidden width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round">
          {open ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
      </button>
      <div ref={panel} id="lp-phone-menu" className="lp-phone-panel" hidden={!open} data-site-menu>
        <ul>
          {items.map((item) => <li key={item.id}><NavLink item={item} onFollow={() => { setOpen(false); }} /></li>)}
        </ul>
      </div>
    </div>
  );
}

/**
 * The site's bar (D-175), the same on every page outside the studio (D-204):
 * the logo, which always goes to the home page (signed in, the home page
 * still, not the studio: src/account/home.ts); the site's links; and the
 * account. Signed in, the account is the person's avatar and first name and
 * the one account menu (src/account/AccountMenu.tsx), never Sign in; while
 * the account is being asked for in a browser that was signed in, a quiet
 * place for it.
 *
 * The links follow who is looking (D-208, src/landing/siteNav.ts): signed
 * out, the shop window, under Menu on a phone. Signed in, the bar carries
 * actions only (D-208, revised): Open Studio, Messages as the inbox button
 * for someone on a team, and the profile, whose menu holds every place; the
 * one link is Upgrade for someone on Free, small enough to stay in the bar on
 * a phone, so there is no Menu.
 */
export function Header({ page = 'home', create }: {
  page?: SitePage;
  /** Home's own Create button (D-213), in place of Open Studio. */
  create?: ReactNode;
}): React.JSX.Element {
  const viewer = useNavViewer();
  const signedIn = viewer.status === 'signed-in';
  // Signed in, the logo is Home (D-213); on the page the logo names, the top of it.
  // Elsewhere, "<name>, Home" to Home signed in and the name alone to the landing page signed out (D-231).
  const brand = page === 'home' || (page === 'portal' && signedIn)
    ? { href: '#main', label: `${BRAND.name}, top of the page` }
    : brandLink(signedIn);
  const { label, ...link } = brand;
  // Signed out, "Your designs" goes to Home when this browser keeps any (D-213 decision 3).
  const hasDesigns = useDeviceHasDesigns(viewer.status === 'signed-out' && page !== 'portal');
  const items = siteNavItems(viewer, page, { hasDesigns });
  return (
    <header className="lp-header">
      <nav className="lp-nav glass" aria-label="Main" data-site-nav-viewer={viewer.status}>
        <a {...link} className="lp-brand" aria-label={label} data-site-brand>
          <Mark />
          <span>{BRAND.name}</span>
        </a>
        <ul className={signedIn ? 'lp-links lp-links--signed-in' : 'lp-links'}>
          {items.map((item) => <li key={item.id}><NavLink item={item} /></li>)}
        </ul>
        <div className="lp-nav-end">
          {/* Signed in, the one link (Upgrade) stays in the bar: no Menu. */}
          {!signedIn && <PhoneMenu items={items} />}
          <ThemeButton className="lp-hide-sm" />
          {create ?? <OpenStudio tone="ink" />}
          {/* The account is the last thing in the bar (D-205), as in the studio's: Messages and the profile button, or Sign in. */}
          <SiteAccountMenu
            current={page === 'portal' ? 'home' : page === 'designs' ? 'designs' : page === 'team' ? 'team' : page === 'account' ? 'profile' : page === 'inbox' ? 'inbox' : 'other'}
            signedOut={(
              <button type="button" data-sign-in onClick={() => {
                // On Home, signing in stays on Home (D-213); elsewhere it opens the studio, as before.
                if (page === 'portal' || page === 'designs') void requestSignIn({ returnTo: page === 'portal' ? '/home' : '/designs' });
                // On Help, a legal page or "Page not found", signing in stays on the page being read (D-231).
                else if (page === 'help' || page === 'legal' || page === 'notfound') void requestSignIn({ returnTo: `${location.pathname}${location.search}` });
                else signInAndOpenStudio();
              }} className="ui-btn ui-btn--quiet lp-signin">
                Sign in
              </button>
            )}
          />
        </div>
      </nav>
    </header>
  );
}

/* ── Hero ────────────────────────────────────────────────────────────────── */

const STRIP = ['pd-spotlight', 'halo-breathe', 'quick-pitch', 'tile-pulse', 'bp-brand-guidelines'] as const;

type NetworkInformation = { readonly saveData?: boolean; readonly effectiveType?: string };

/** The moving picture is worth its download on most connections, not on one the person asked to spare. */
function canAnimate(): boolean {
  const connection = (navigator as Navigator & { connection?: NetworkInformation }).connection;
  return connection?.saveData !== true && !['slow-2g', '2g'].includes(connection?.effectiveType ?? '4g');
}

function Hero(): React.JSX.Element {
  return (
    <section className="lp-hero lp-wrap" aria-labelledby="hero-title">
      <div className="lp-hero-copy">
        <p className="lp-eyebrow">Photo to motion, in your browser</p>
        <h1 id="hero-title" className="lp-display">
          Your photos, <em>moving</em> in minutes.
        </h1>
        <p className="lp-lede">
          Pick a design, add your photos and export a post or a video that moves. You do not need to have edited before.
        </p>
        <div className="lp-actions">
          <OpenStudio />
          <a href="#designs" className="ui-btn ui-btn--secondary lp-cta">Browse designs</a>
        </div>
        <NameLine />
      </div>
      <HeroStage />
    </section>
  );
}

/**
 * How to say the name and what it means, once, under the buttons (D-198):
 * the name, how to say it in brackets, then what it means (BRAND.pronunciation
 * and BRAND.tagline). The spelling-out is for reading only. A screen reader
 * says the name itself, and would read the spelling-out as a strange word or
 * letter by letter, so it is hidden from them: they hear the name and what it
 * means.
 */
function NameLine(): React.JSX.Element {
  return (
    <p className="lp-say" data-name-line>
      <span className="lp-say-name">{BRAND.name}</span>
      <span className="lp-say-how" aria-hidden="true"> ({BRAND.pronunciation})</span>
      : {BRAND.tagline}
    </p>
  );
}

function HeroStage(): React.JSX.Element {
  const reduced = useReducedMotion();
  const [stage, onScreen] = useOnScreen<HTMLDivElement>();
  const tall = useRef<HTMLCanvasElement>(null);
  const square = useRef<HTMLCanvasElement>(null);
  const [player, setPlayer] = useState<HeroPlayer | null>(null);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');

  useEffect(() => {
    const changed = (): void => { setVisible(document.visibilityState === 'visible'); };
    document.addEventListener('visibilitychange', changed);
    return () => { document.removeEventListener('visibilitychange', changed); };
  }, []);

  // The renderer once the page has loaded: the stills are already showing.
  useEffect(() => {
    if (!canAnimate()) return undefined;
    let alive = true;
    let made: HeroPlayer | null = null;
    const start = (): void => {
      const canvases = [tall.current, square.current].filter((c): c is HTMLCanvasElement => c !== null);
      import('./lazy')
        .then(({ startHero }) => startHero(canvases, HERO_DESIGNS))
        .then((p) => {
          made = p;
          if (alive) setPlayer(p);
          else p.dispose();
        })
        .catch((error: unknown) => {
          // The stills stay: the page is whole without the moving picture.
          console.warn(`${BRAND.name}: the landing picture stayed still.`, error);
        });
    };
    const cancel = whenSettled(start, 1_500);
    return () => {
      alive = false;
      cancel();
      made?.dispose();
    };
  }, []);

  const playing = player !== null && !reduced && !paused && onScreen && visible;
  useEffect(() => { player?.setPlaying(playing); }, [player, playing]);

  const drawn = player !== null;
  return (
    <div ref={stage} className="lp-stage" data-hero data-hero-playing={playing ? 'true' : 'false'}>
      <figure className="lp-frame lp-frame--tall" aria-label={`A gallery design for a phone, made in ${BRAND.name}`}>
        <img src={THUMB('flow-polaroid-pass', '9:16')} alt="" width={270} height={480} />
        <canvas ref={tall} aria-hidden data-hero-canvas className={drawn ? 'is-drawn' : ''} />
      </figure>
      <figure className="lp-frame lp-frame--square" aria-label={`A video thumbnail design, made in ${BRAND.name}`}>
        <img src={THUMB('tn-youtube-bold', '1:1')} alt="" width={240} height={240} />
        <canvas ref={square} aria-hidden data-hero-canvas className={drawn ? 'is-drawn' : ''} />
      </figure>
      <p className="lp-float lp-float--a glass" aria-hidden>
        <span className="lp-dot" /> <b>Exported</b> 1080p MP4
      </p>
      <p className="lp-float lp-float--b glass" aria-hidden>Stickers, sounds and text</p>
      <div className="lp-strip glass" aria-hidden>
        {STRIP.map((id) => <img key={id} src={THUMB(id, '1:1')} alt="" width={64} height={64} loading="lazy" decoding="async" />)}
      </div>
      {drawn && !reduced && (
        <button
          type="button"
          className="lp-pause"
          data-hero-pause
          aria-pressed={paused}
          onClick={() => { setPaused((p) => !p); }}
        >
          <svg aria-hidden width={14} height={14} viewBox="0 0 24 24" fill="currentColor">
            {paused ? <path d="M8 5.5v13l10.5-6.5z" /> : <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />}
          </svg>
          {paused ? 'Play' : 'Pause'}
          <span className="sr-only"> the moving designs</span>
        </button>
      )}
    </div>
  );
}

/* ── How it works ────────────────────────────────────────────────────────── */

function HowItWorks(): React.JSX.Element {
  return (
    <section id="how" className="lp-section lp-wrap" aria-labelledby="how-title">
      <Reveal>
        <h2 id="how-title" className="lp-h2">Three steps from photo to post.</h2>
      </Reveal>
      <ol className="lp-steps">
        <Reveal as="li" className="lp-step">
          <div className="lp-step-art lp-fan" aria-hidden>
            {(['bp-brand-guidelines', 'pd-spotlight', 'flow-polaroid-pass'] as const).map((id) => (
              <img key={id} src={THUMB(id, '4:5')} alt="" width={96} height={120} loading="lazy" decoding="async" />
            ))}
          </div>
          <h3>Pick a design</h3>
          <p>Start from one made for what you need to say: a sale, a new hire, a product, a set of photos.</p>
        </Reveal>
        <Reveal as="li" className="lp-step">
          <div className="lp-step-art lp-photos" aria-hidden>
            {/* Three of the hero's own photographs, its small copies (D-184, D-186): already fetched, nothing more to download. */}
            {(['a06-celebration-dance', 'b03-latte', 'c07-shop-owner'] as const).map((name) => (
              <img key={name} src={heroPhotoUrl(name)} alt="" width={84} height={84} loading="lazy" decoding="async" />
            ))}
          </div>
          <h3>Add your photos</h3>
          <p>Drop them in. The design places, crops and moves them. Change any word, colour or photo.</p>
        </Reveal>
        <Reveal as="li" className="lp-step">
          <div className="lp-step-art lp-export" aria-hidden>
            <img src={THUMB('quick-pitch', '9:16')} alt="" width={68} height={120} loading="lazy" decoding="async" />
            <span className="lp-file"><b>MP4</b> 1080 × 1920</span>
            <span className="lp-file"><b>PNG</b> 1080 × 1350</span>
          </div>
          <h3>Export</h3>
          <p>Save a picture for a post or a thumbnail, or a video for Reels, TikTok and Stories.</p>
        </Reveal>
      </ol>
    </section>
  );
}

/* ── The designs ─────────────────────────────────────────────────────────── */

type ShowcaseModule = typeof Lazy;

function Showcase(): React.JSX.Element {
  const [near, setNear] = useState(false);
  const [box, on] = useOnScreen<HTMLElement>('600px 0px');
  const [data, setData] = useState<ShowcaseModule | null>(null);
  const [filter, setFilter] = useState('all');
  const [failed, setFailed] = useState(false);

  useEffect(() => { if (on) setNear(true); }, [on]);
  useEffect(() => {
    if (!near || data !== null) return;
    import('./lazy').then(setData).catch(() => { setFailed(true); });
  }, [near, data]);

  const filters: readonly ShowcaseFilter[] = data?.SHOWCASE_FILTERS ?? [];
  const cards: readonly ShowcaseCard[] = data?.showcaseCards(filter) ?? [];

  return (
    <section id="designs" ref={box} className="lp-section lp-wrap" aria-labelledby="designs-title">
      <Reveal>
        <h2 id="designs-title" className="lp-h2">Designs for what you need to say.</h2>
        <p className="lp-sub">
          {data ? `${data.libraryCount()} designs and videos, ` : 'Designs and videos, '}
          grouped by what they are for. Open any of them in the studio.
        </p>
      </Reveal>
      <div className="lp-filters" role="group" aria-label="Show designs for">
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => { setFilter(f.id); }}
            className={`ui-chip lp-filter ${filter === f.id ? 'chip-on' : ''}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      {failed ? (
        <p className="lp-sub" role="status">The designs did not load. They are all in the studio.</p>
      ) : (
        <ul className="lp-grid" aria-busy={data === null} data-showcase>
          {data === null
            ? Array.from({ length: 8 }, (_, i) => <li key={i} className="lp-card lp-card--wait" aria-hidden />)
            : cards.map((c) => <DesignCard key={c.id} card={c} />)}
        </ul>
      )}
    </section>
  );
}

function DesignCard({ card }: { card: ShowcaseCard }): React.JSX.Element {
  const search = `?template=${encodeURIComponent(card.id)}&aspect=${encodeURIComponent(card.aspect)}`;
  return (
    <li className="lp-card">
      <a
        href={`/studio${search}`}
        data-design-link={card.id}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          openStudio(search);
        }}
      >
        <span className={`lp-card-pic ${card.video ? 'is-tall' : ''}`}>
          <img src={card.still} alt="" loading="lazy" decoding="async" />
          {card.pro && <span className="lp-pro">Pro</span>}
        </span>
        <span className="lp-card-name">{card.name}</span>
        <span className="lp-card-purpose">{card.video ? 'Video' : card.purpose.replace(/&/g, 'and')}</span>
        <span className="sr-only">, open in the studio</span>
      </a>
    </li>
  );
}

/* ── Image and Video ─────────────────────────────────────────────────────── */

function Modes(): React.JSX.Element {
  return (
    <section className="lp-section lp-wrap" aria-labelledby="modes-title">
      <Reveal>
        <h2 id="modes-title" className="lp-h2">An image or a video. You choose.</h2>
      </Reveal>
      <div className="lp-modes">
        <Reveal className="lp-mode lp-mode--image">
          <div className="lp-mode-copy">
            <h3>Image</h3>
            <p>One design that plays once and rests on its picture. Save it as a PNG or JPEG, sized for a post, a thumbnail or a cover.</p>
            <p className="lp-mode-foot">Posts, thumbnails and covers</p>
          </div>
          <img src={THUMB('bp-milestone', '4:5')} alt="An image design: a business post" width={240} height={300} loading="lazy" decoding="async" />
        </Reveal>
        <Reveal className="lp-mode lp-mode--video">
          <div className="lp-mode-copy">
            <h3>Video</h3>
            <p>Scenes in order, with sound and transitions between them. Export an MP4 up to 1080p for your social feeds.</p>
            <p className="lp-mode-foot">Reels, TikTok, Stories and ads</p>
          </div>
          <img src={THUMB('story-big-news', '9:16')} alt="A video design: a news announcement" width={180} height={320} loading="lazy" decoding="async" />
        </Reveal>
      </div>
    </section>
  );
}

/* ── What is in the studio ───────────────────────────────────────────────── */

function Features(): React.JSX.Element {
  return (
    <section className="lp-section lp-wrap" aria-labelledby="features-title">
      <Reveal>
        <h2 id="features-title" className="lp-h2">What is in the studio.</h2>
      </Reveal>
      <div className="lp-bento">
        <Reveal className="lp-tile lp-tile--wide lp-tile--picture">
          <div>
            <h3>Stickers and elements</h3>
            <p>Shapes, arrows, badges and stickers to drop on any design, each with its own way in and out.</p>
          </div>
          <img src={THUMB('el-eyebrow-title', '1:1')} alt="" width={200} height={200} loading="lazy" decoding="async" />
        </Reveal>
        <Reveal className="lp-tile lp-tile--warm">
          <h3>Sounds</h3>
          <p>A library of sounds made for short videos, or your own, trimmed to fit.</p>
          <span className="lp-wave" aria-hidden>{Array.from({ length: 24 }, (_, i) => <i key={i} style={{ height: `${28 + Math.round(60 * Math.abs(Math.sin(i * 1.7)))}%` }} />)}</span>
        </Reveal>
        <Reveal className="lp-tile">
          <h3>Every part editable</h3>
          <p>Each word, colour and photo in a design is yours to move, resize and restyle.</p>
        </Reveal>
        <Reveal className="lp-tile">
          <h3>Works offline</h3>
          <p>Once it has opened, the studio keeps working without a connection, and saves as you go. Install it like an app.</p>
        </Reveal>
        <Reveal className="lp-tile lp-tile--ink">
          <h3>Built with access in mind</h3>
          <p>
            Keyboard shortcuts, screen reader labels, clear contrast in light and dark, and less motion when you ask for
            it. Our <a href="/accessibility" className="lp-tile-link">accessibility statement</a> says what works and what does not yet.
          </p>
        </Reveal>
      </div>
    </section>
  );
}

/* ── How it works today ──────────────────────────────────────────────────── */

function Today(): React.JSX.Element {
  return (
    <section className="lp-section lp-wrap" aria-labelledby="today-title">
      <Reveal className="lp-today">
        <h2 id="today-title" className="lp-h2">How it works today.</h2>
        <p>
          Everything happens in your browser. Your photos and designs are kept on this device, and nothing is uploaded
          to make or export them.
        </p>
        <p>
          Sign in, and your projects and their photos are also saved to your account, so they open on your other
          devices. Signed out, nothing leaves this device. Our <a href="/privacy" className="lp-inline-link">privacy
          policy</a> says what is kept, and for how long.
        </p>
      </Reveal>
    </section>
  );
}

/* ── Pricing ─────────────────────────────────────────────────────────────── */

export function durationWords(ms: number): string {
  return ms >= 60_000 ? `${ms / 60_000} minute${ms === 60_000 ? '' : 's'}` : `${ms / 1_000} seconds`;
}

function Pricing(): React.JSX.Element {
  // From the plans themselves (src/entitlements, src/plans), so the page and the studio never disagree.
  const free = getLimits('free', 'motionAd');
  const pro = getLimits('pro', 'motionAd');
  const usd = (cents: number): string => formatMoney(cents / 100, 'USD');
  const smallestTeam = DEFAULT_CATALOGUE.teams[0];
  return (
    <section id="pricing" className="lp-section lp-wrap" aria-labelledby="pricing-title">
      <Reveal>
        <h2 id="pricing-title" className="lp-h2">Pricing.</h2>
        <p className="lp-sub">Start free, for as long as you like. Try Pro free for 7 days, with no card.</p>
      </Reveal>
      <div className="lp-plans">
        <Reveal className="lp-plan lp-plan--free">
          <h3>Free</h3>
          <p className="lp-price">{usd(0)}</p>
          <ul>
            <li>Every free design, in Image and Video</li>
            <li>Images up to {free.maxImageShortEdge} pixels on the short side</li>
            <li>Videos up to {durationWords(free.maxDurationMs)}</li>
            <li>A small mark on what you export</li>
            {/* Only where the plan can be switched (D-122, D-187): a development build. */}
            {TIER_SWITCHABLE && <li>In a development build, the account menu's switch tries Pro's limits</li>}
          </ul>
          <OpenStudio />
        </Reveal>
        <Reveal className="lp-plan lp-plan--pro">
          <h3>Pro</h3>
          <p className="lp-price">{usd(DEFAULT_CATALOGUE.pro.monthlyCents)} a month</p>
          <ul>
            <li>No mark on what you export</li>
            <li>Videos up to {durationWords(pro.maxDurationMs)}</li>
            <li>Images up to {pro.maxImageShortEdge} pixels, for 4K and print</li>
            <li>Pro designs, and your own video clips</li>
            {smallestTeam && <li>Teams from {usd(smallestTeam.monthlyCents)} a month for {smallestTeam.seats} people, with {formatStorage(smallestTeam.storageGb)} shared</li>}
          </ul>
          <a href="/pricing" className="ui-btn ui-btn--secondary lp-cta" data-see-plans>
            See plans and prices
            <Arrow />
          </a>
        </Reveal>
      </div>
    </section>
  );
}

/* ── Last call and footer ────────────────────────────────────────────────── */

function LastCall(): React.JSX.Element {
  return (
    <section className="lp-section lp-wrap" aria-labelledby="last-title">
      <Reveal className="lp-last">
        <h2 id="last-title" className="lp-display lp-display--sm">Make your first one now.</h2>
        <p>It opens in your browser. Nothing to install.</p>
        <OpenStudio />
      </Reveal>
    </section>
  );
}

/**
 * The shared footer (D-194): the site's own links, then the legal pages in
 * the same place as on every page. On the landing site's other pages (D-188)
 * the sections link back to the landing page.
 */
export function Footer({ page = 'home' }: { page?: SitePage }): React.JSX.Element {
  const home = page === 'home' ? '' : '/';
  return (
    <SiteFooter
      home={page === 'home'}
      links={[
        { href: `${home}#designs`, label: 'Templates' },
        { href: `${home}#how`, label: 'How it works' },
        { href: '/pricing', label: 'Pricing' },
        // Help on every page's footer (D-231).
        { href: HELP_PATH, label: 'Help' },
      ]}
    />
  );
}
