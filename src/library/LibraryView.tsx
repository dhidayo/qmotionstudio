import { Suspense, lazy, memo, useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Aspect } from '@/core/types';
import { FRAME_SIZES } from '@/export/frameSizes';
import { MAX_NAME } from '@/document/designName';
import { MODE_LABEL } from '@/document/modeNames';
import type { DesignSummary } from '@/persist/summaries';
import { ago } from '@/home/time';
import { WHERE_WORDS } from '@/home/where';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { useLayout } from '@/ui/shell/useLayout';
import { copyDesign, renameDesign } from './actions';
import { moveToBin, restoreFromBin } from './binActions';
import { FindHelp } from './FindHelp';
import { FolderRail } from './FolderRail';
import { filterByFolder, folderCounts, folderIndex, type FolderDesign, type FolderView } from './folderRules';
import { useFolderSync, useFolders } from './folders';
import { MoveToFolderDialog } from './MoveToFolderDialog';
import { shareAgain } from './shareAgain';
import {
  applyQuery, isNarrowed, MAX_SEARCH, readQuery, SHAPES, viewCounts, writeQuery,
  type KindFilter, type LibraryDesign, type LibraryQuery, type LibrarySort, type LibraryView as ViewId, type OwnerFilter,
} from './model';
import { useLibrary, type LibraryData } from './useLibrary';

/**
 * The library's body (D-219): every design the person can open, with a
 * search, a sort, filters and four views (All designs, Starred, Shared with
 * team, Bin). Drawn by the page at `/designs` (./LibraryPage.tsx) and kept
 * free of the site's own navigation, so the shared frame of signed-in pages
 * can hold it as it is.
 *
 * Every choice is in the address, so Back goes to the list as it was. The
 * search narrows the list as the person types, and the address follows
 * without filling the history. A thousand designs stay quick: the list is
 * drawn a page at a time as it scrolls into view (PAGE), and the filtering
 * itself is a few milliseconds (model.test.ts).
 *
 * Each card has a menu to open, rename, copy, star, file in a folder or
 * move a design to the Bin without opening it; a teammate's design offers
 * Open only. Signed in, the folders (D-224) sit beside the designs on a
 * computer and in a picker on a phone. Nothing about the visit is counted
 * or sent.
 */

const BinView = lazy(() => import('./BinView'));

/** Cards drawn at first, and added each time the end of the list comes into view. */
export const PAGE = 48;

const VIEW_NAMES: Readonly<Record<ViewId, string>> = { all: 'All designs', starred: 'Starred', shared: 'Shared with team', bin: 'Bin' };
const SORT_NAMES: Readonly<Record<LibrarySort, string>> = { edited: 'Last edited', created: 'Date created', name: 'Name, A to Z' };
const KIND_NAMES: Readonly<Record<KindFilter, string>> = { any: 'All kinds', image: 'Images', video: 'Videos' };
const OWNER_NAMES: Readonly<Record<OwnerFilter, string>> = { any: 'Anyone’s', mine: 'Mine', shared: 'Shared with the team' };

/** A design as the folders know it (D-224): whose it is, and whether the team has it. */
const folderDesign = (design: LibraryDesign): FolderDesign => ({ ownerId: design.ownerId ?? '', projectId: design.id, onTeam: design.shared });

/** A short note over the page, with one thing to do (Undo, Share with the team again); gone after a while. */
type Notice = { readonly words: string; readonly action?: { readonly label: string; readonly run: () => void } };

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
}

/* ── The address ───────────────────────────────────────────────────────── */

/** The choices, kept in the address: a new entry for a view, sort or filter; the same one while typing. */
function useAddressQuery(): readonly [LibraryQuery, (next: LibraryQuery, how?: 'push' | 'replace') => void] {
  const [query, setQuery] = useState<LibraryQuery>(() => readQuery(location.search));
  useEffect(() => {
    const back = (): void => { setQuery(readQuery(location.search)); };
    window.addEventListener('popstate', back);
    return () => { window.removeEventListener('popstate', back); };
  }, []);
  const change = useCallback((next: LibraryQuery, how: 'push' | 'replace' = 'push') => {
    setQuery(next);
    const url = `${location.pathname}${writeQuery(next)}`;
    if (how === 'push') history.pushState(history.state, '', url);
    else history.replaceState(history.state, '', url);
  }, []);
  return [query, change] as const;
}

/** The clock for "2 h ago", read in an effect and once a minute, never while drawing. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(Date.now()); }, 60_000);
    return () => { window.clearInterval(timer); };
  }, []);
  return now;
}

/* ── The body ──────────────────────────────────────────────────────────── */

export function LibraryView(): React.JSX.Element {
  const data = useLibrary();
  const [query, change] = useAddressQuery();
  const shown = useDeferredValue(query);
  const now = useNow();
  const [said, setSaid] = useState('');
  const say = useCallback((words: string) => { setSaid(''); requestAnimationFrame(() => { setSaid(words); }); }, []);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusHeading = useCallback(() => { heading.current?.focus(); }, []);
  const onTeam = data.home.team !== null;
  const counts = useMemo(() => viewCounts(data.designs ?? []), [data.designs]);
  const results = useMemo(() => (data.designs === null ? null : applyQuery(data.designs, shown)), [data.designs, shown]);
  const view = query.view;
  const labels = data.home.ownLabels;

  const views: readonly ViewId[] = onTeam || view === 'shared' ? ['all', 'starred', 'shared', 'bin'] : ['all', 'starred', 'bin'];
  const countOf = (id: ViewId): number | null => (id === 'bin' || data.designs === null ? null : counts[id]);

  // The folders (D-224): signed in to the account only. Choosing one narrows the view as the other choices do.
  const signedIn = data.home.viewer.status === 'signed-in' && data.home.viewer.server;
  useFolderSync(signedIn);
  const folderData = useFolders((state) => state.data);
  const [folder, setFolder] = useState<FolderView>(null);
  const index = useMemo(() => folderIndex(folderData), [folderData]);
  const shownFolder = signedIn ? folder : null;
  const inFolder = useMemo(
    () => (results === null || shownFolder === null ? results : filterByFolder(results, shownFolder, index, folderDesign)),
    [results, shownFolder, index],
  );
  const folderTotals = useMemo(() => folderCounts(data.designs ?? [], index, folderDesign), [data.designs, index]);
  const [moving, setMoving] = useState<LibraryDesign | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    if (notice === null) return undefined;
    const timer = window.setTimeout(() => { setNotice(null); }, notice.action === undefined ? 6000 : 10_000);
    return () => { window.clearTimeout(timer); };
  }, [notice]);
  const { refresh } = data.home;
  // Back from the Bin, a design restored or deleted there shows as it now is.
  const wasBin = useRef(view === 'bin');
  useEffect(() => {
    if (wasBin.current && view !== 'bin') refresh();
    wasBin.current = view === 'bin';
  }, [view, refresh]);
  const tellNotice = useCallback((next: Notice) => { setNotice(next); say(next.words); }, [say]);

  return (
    <div className="lib" data-library data-library-view={view}>
      <div className="lib-head">
        <h1 ref={heading} tabIndex={-1} className="lib-title">Designs</h1>
        <SearchBox query={query} change={change} />
      </div>
      <nav className="lib-views" aria-label="Designs to show">
        <ul>
          {views.map((id) => {
            const count = countOf(id);
            return (
              <li key={id}>
                <a
                  href={`/designs${writeQuery({ ...query, view: id })}`}
                  aria-current={view === id ? 'page' : undefined}
                  data-library-view-link={id}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                    event.preventDefault();
                    if (id !== view) change({ ...query, view: id });
                  }}
                >
                  {VIEW_NAMES[id]}
                  {count !== null && <span className="lib-count" aria-label={`, ${plural(count, 'design')}`}>{count.toLocaleString('en-GB')}</span>}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      {/*
        The folders (D-224): a list beside the designs on a computer, a
        picker under the views on a phone (library.css's `lib-folders`).
      */}
      {signedIn && view !== 'bin' && (
        <div className="lib-folders" data-library-folders>
          <FolderRail view={folder} onView={setFolder} counts={folderTotals} />
        </div>
      )}
      <div className="lib-body">
        {view === 'bin'
          ? (
            <>
              <Suspense fallback={<p className="hm-quiet" role="status">Loading the Bin…</p>}><BinView /></Suspense>
              <FindHelp place="bin" className="lib-find-help" />
            </>
          )
          : (
            <>
              <Toolbar query={query} change={change} onTeam={onTeam} />
              <Results
                data={data}
                query={shown}
                results={inFolder}
                now={now}
                labels={labels}
                say={say}
                notify={tellNotice}
                onTeam={onTeam}
                canFile={signedIn}
                onMove={setMoving}
                clear={() => { change({ ...query, q: '', kind: 'any', shape: 'any', owner: 'any' }); setFolder(null); }}
                afterRemove={focusHeading}
              />
              <FindHelp place={query.view === 'shared' ? 'shared' : 'library'} className="lib-find-help" />
            </>
          )}
      </div>
      {moving !== null && (
        <MoveToFolderDialog
          design={{ ownerId: moving.ownerId ?? '', projectId: moving.id, name: moving.name, onTeam: moving.shared, saved: moving.inAccount || !moving.mine }}
          onClose={() => { setMoving(null); }}
          // A Team folder may have shared it: the team's designs are asked again.
          onMoved={(words) => { if (words !== '') tellNotice({ words }); refresh(); }}
        />
      )}
      {notice !== null && (
        <div className="ui-toast lib-notice" data-library-notice>
          <span>{notice.words}</span>
          {notice.action !== undefined && (
            <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" data-library-notice-action onClick={() => { const run = notice.action?.run; setNotice(null); run?.(); }}>
              {notice.action.label}
            </button>
          )}
          <button type="button" className="ui-btn ui-btn--quiet ui-btn--sm" aria-label="Close" onClick={() => { setNotice(null); }}>✕</button>
        </div>
      )}
      <p role="status" className="sr-only" data-library-status>{said}</p>
    </div>
  );
}

/* ── Search and the choices ────────────────────────────────────────────── */

function SearchGlyph(): React.JSX.Element {
  return (
    <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round">
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </svg>
  );
}

function SearchBox({ query, change }: { readonly query: LibraryQuery; readonly change: (next: LibraryQuery, how?: 'push' | 'replace') => void }): React.JSX.Element {
  return (
    <div className="lib-search" role="search">
      <SearchGlyph />
      <input
        type="search"
        className="ui-field lib-search-field"
        aria-label="Search designs"
        placeholder="Search designs"
        maxLength={MAX_SEARCH}
        value={query.q}
        data-library-search
        onChange={(event) => { change({ ...query, q: event.target.value }, 'replace'); }}
      />
    </div>
  );
}

function Choice<T extends string>({ label, value, options, names, onChange, data }: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly T[];
  readonly names: (option: T) => string;
  readonly onChange: (next: T) => void;
  readonly data: string;
}): React.JSX.Element {
  const id = useId();
  return (
    <div className="lib-choice">
      <label htmlFor={id} className="lib-choice-label">{label}</label>
      <select id={id} className="ui-field lib-select" value={value} data-library-choice={data} onChange={(event) => { onChange(event.target.value as T); }}>
        {options.map((option) => <option key={option} value={option}>{names(option)}</option>)}
      </select>
    </div>
  );
}

function Toolbar({ query, change, onTeam }: { readonly query: LibraryQuery; readonly change: (next: LibraryQuery) => void; readonly onTeam: boolean }): React.JSX.Element {
  const shapes: readonly ('any' | Aspect)[] = ['any', ...SHAPES];
  // A phone folds the choices behind one button, so the designs start near the top; the search and the views stay.
  const phone = useLayout() === 'phone';
  const [unfolded, setUnfolded] = useState(false);
  const panel = useId();
  const chosen = (query.sort !== 'edited' ? 1 : 0) + (query.kind !== 'any' ? 1 : 0) + (query.shape !== 'any' ? 1 : 0) + (query.owner !== 'any' ? 1 : 0);
  const layoutSwitch = (
    <div className="hm-switch lib-layout" role="group" aria-label="Show as">
      {(['grid', 'list'] as const).map((layout) => (
        <button key={layout} type="button" aria-pressed={query.layout === layout} data-library-layout={layout} onClick={() => { change({ ...query, layout }); }}>
          {layout === 'grid' ? 'Grid' : 'List'}
        </button>
      ))}
    </div>
  );
  if (phone && !unfolded) {
    return (
      <div className="lib-toolbar lib-toolbar--folded" data-library-toolbar="folded">
        <button type="button" className="ui-btn ui-btn--secondary lib-filter-button" aria-expanded={false} aria-controls={panel} data-library-filter-button onClick={() => { setUnfolded(true); }}>
          Filter and sort{chosen > 0 && <span className="lib-count" aria-label={`, ${plural(chosen, 'choice')} made`}>{chosen}</span>}
        </button>
        {layoutSwitch}
      </div>
    );
  }
  return (
    <div className="lib-toolbar" data-library-toolbar>
      {phone && (
        <button type="button" className="ui-btn ui-btn--secondary lib-filter-button" aria-expanded aria-controls={panel} data-library-filter-button onClick={() => { setUnfolded(false); }}>
          Hide filter and sort
        </button>
      )}
      <div id={panel} className="contents">
      <Choice label="Sort by" value={query.sort} options={['edited', 'created', 'name'] as const} names={(s) => SORT_NAMES[s]} onChange={(sort) => { change({ ...query, sort }); }} data="sort" />
      <Choice label="Kind" value={query.kind} options={['any', 'image', 'video'] as const} names={(k) => KIND_NAMES[k]} onChange={(kind) => { change({ ...query, kind }); }} data="kind" />
      <Choice
        label="Shape"
        value={query.shape}
        options={shapes}
        names={(s) => (s === 'any' ? 'All shapes' : `${FRAME_SIZES[s].name} (${s})`)}
        onChange={(shape) => { change({ ...query, shape }); }}
        data="shape"
      />
      {onTeam && query.view === 'all' && (
        <Choice label="Whose" value={query.owner} options={['any', 'mine', 'shared'] as const} names={(o) => OWNER_NAMES[o]} onChange={(owner) => { change({ ...query, owner }); }} data="owner" />
      )}
      </div>
      {layoutSwitch}
    </div>
  );
}

/* ── The results ───────────────────────────────────────────────────────── */

/** How many to draw: PAGE more each time the end of the list comes into view, from the top again for each new search. */
function useWindow(total: number, reset: unknown): { readonly limit: number; readonly end: React.RefCallback<HTMLElement> } {
  const [limit, setLimit] = useState(PAGE);
  const [seen, setSeen] = useState(reset);
  if (seen !== reset) { setSeen(reset); setLimit(PAGE); }
  const observer = useRef<IntersectionObserver | null>(null);
  const end = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect();
    if (node === null || typeof IntersectionObserver !== 'function') return;
    observer.current = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setLimit((n) => n + PAGE);
    }, { rootMargin: '800px 0px' });
    observer.current.observe(node);
  }, []);
  useEffect(() => () => { observer.current?.disconnect(); }, []);
  return { limit: Math.min(limit, total), end };
}

function Results({ data, query, results, now, labels, say, notify, onTeam, canFile, onMove, clear, afterRemove }: {
  readonly data: LibraryData;
  readonly query: LibraryQuery;
  readonly results: readonly LibraryDesign[] | null;
  readonly now: number;
  readonly labels: boolean;
  readonly say: (words: string) => void;
  readonly notify: (notice: Notice) => void;
  readonly onTeam: boolean;
  /** Signed in to the account: a design can be filed in a folder. */
  readonly canFile: boolean;
  readonly onMove: (design: LibraryDesign) => void;
  readonly clear: () => void;
  readonly afterRemove: () => void;
}): React.JSX.Element {
  const total = results?.length ?? 0;
  const { limit, end } = useWindow(total, results);
  const [renaming, setRenaming] = useState<LibraryDesign | null>(null);
  const narrowed = isNarrowed(query);
  const waitingForAccount = data.home.viewer.status !== 'signed-out' && data.home.cloud.state === 'waiting';
  const words = results === null ? '' : narrowed || query.view !== 'all' ? `${plural(total, 'design')} found` : plural(total, 'design');

  const { toggleStar } = data;
  const { refresh } = data.home;
  const act = useCallback(async (design: LibraryDesign, action: CardAction) => {
    if (action === 'move') { onMove(design); return; }
    if (action === 'star') { say(await toggleStar(design)); return; }
    if (action === 'copy') {
      const result = await copyDesign(design);
      say(result.ok ? `Copy saved as “${result.value.name}”.` : result.message);
      if (result.ok) refresh();
      return;
    }
    // Into the Bin (D-220), never deleted from here: Undo puts it back, and the Bin keeps it for 30 days.
    try {
      const result = await moveToBin(design);
      if (!result.ok) { notify({ words: result.message }); return; }
      const undo = async (): Promise<void> => {
        const back = await restoreFromBin(design.id);
        if (!back.ok) { notify({ words: back.message }); return; }
        refresh();
        // Restoring never shares it again by itself (D-220): the person chooses.
        notify(back.wasShared === true || result.unshared === true
          ? { words: `“${design.name}” is back, no longer shared with your team.`, action: { label: 'Share with the team again', run: () => { void shareAgain(design.id).then(notify).then(refresh); } } }
          : { words: `“${design.name}” is back where it was.` });
      };
      notify({
        words: `Moved “${design.name}” to the Bin.${result.unshared === true ? ' It is no longer shared with your team.' : ''}`,
        action: { label: 'Undo', run: () => { void undo(); } },
      });
      refresh();
      afterRemove();
    } catch (error: unknown) {
      console.error('Could not move the design to the Bin.', error);
      notify({ words: 'Could not move that design to the Bin. Try again.' });
      refresh();
    }
  }, [toggleStar, refresh, say, notify, onMove, afterRemove]);

  return (
    <section className="lib-results" aria-labelledby="lib-results-title" aria-busy={results === null || waitingForAccount} data-library-results>
      <h2 id="lib-results-title" className="sr-only">{VIEW_NAMES[query.view]}</h2>
      <p className="lib-total" aria-live="polite" data-library-count={results === null ? '' : total}>{words}</p>
      {results !== null && total === 0 && (
        <Empty query={query} narrowed={narrowed} onTeam={onTeam} waiting={waitingForAccount} clear={clear} />
      )}
      {results === null && <ul className={query.layout === 'list' ? 'lib-list' : 'hm-grid lib-grid'}><Skeletons /></ul>}
      {results !== null && total > 0 && (
        <ul className={query.layout === 'list' ? 'lib-list' : 'hm-grid lib-grid'} data-library-cards>
          {results.slice(0, limit).map((design) => (
            <Card key={design.key} design={design} now={now} labels={labels} canFile={canFile} onRename={setRenaming} onAct={act} />
          ))}
        </ul>
      )}
      {limit < total && <div ref={end} className="lib-more" aria-hidden data-library-more />}
      {limit < total && <p className="hm-quiet lib-showing">Showing {limit.toLocaleString('en-GB')} of {total.toLocaleString('en-GB')}. More appear as you scroll.</p>}
      {renaming !== null && (
        <RenameDialog
          design={renaming}
          onClose={() => { setRenaming(null); }}
          onSaved={(name) => { setRenaming(null); say(`Renamed to “${name}”.`); data.home.refresh(); }}
        />
      )}
    </section>
  );
}

function Skeletons(): React.JSX.Element {
  return (
    <>
      {Array.from({ length: 8 }, (_, i) => (
        <li key={i} aria-hidden className="hm-card hm-card--skeleton"><span className="hm-thumb" /><span className="hm-card-name">&nbsp;</span><span className="hm-card-meta">&nbsp;</span></li>
      ))}
    </>
  );
}

function Empty({ query, narrowed, onTeam, waiting, clear }: {
  readonly query: LibraryQuery;
  readonly narrowed: boolean;
  readonly onTeam: boolean;
  readonly waiting: boolean;
  readonly clear: () => void;
}): React.JSX.Element {
  if (narrowed) {
    return (
      <div className="hm-empty lib-empty" data-library-empty="search">
        <p className="lib-empty-title">{query.q.trim() !== '' ? `No designs match “${query.q.trim()}”` : 'No designs match these choices'}</p>
        <p className="hm-quiet">Check the spelling, or show every kind and shape.</p>
        <button type="button" className="ui-btn ui-btn--secondary lib-clear" onClick={clear} data-library-clear>Clear the search and choices</button>
        <FindHelp place="search" open />
      </div>
    );
  }
  if (waiting) return <p className="hm-quiet" role="status">Looking in your account…</p>;
  const words = query.view === 'starred'
    ? { title: 'No starred designs yet', line: 'Star a design from its menu to keep it here, one press away.' }
    : query.view === 'shared'
      ? { title: 'Nothing shared with your team yet', line: onTeam ? 'Open a design in the studio and press Share. Everyone on the team can then open it.' : 'Designs shared with a team show here. Sharing comes with a Team plan.' }
      : { title: 'No designs yet', line: 'Start one from Home or the studio, and it shows here.' };
  return (
    <div className="hm-empty lib-empty" data-library-empty={query.view}>
      <p className="lib-empty-title">{words.title}</p>
      <p className="hm-quiet">{words.line}</p>
      {query.view === 'all' && <a href="/studio?new=image" className="ui-btn ui-btn--primary lib-clear">New image</a>}
    </div>
  );
}

/* ── A card ────────────────────────────────────────────────────────────── */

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

function Picture({ design }: { readonly design: LibraryDesign }): React.JSX.Element {
  const url = usePictureUrl(design.summary?.picture);
  const aspect = design.aspect;
  if (url !== null) return <span className="hm-thumb" aria-hidden><img src={url} alt="" loading="lazy" decoding="async" /></span>;
  if (aspect === null || design.mode === null) {
    return <span className="hm-thumb" aria-hidden><span className="hm-placeholder"><span className="hm-placeholder-word">Design</span></span></span>;
  }
  const [w, h] = aspect.split(':').map(Number) as [number, number];
  return (
    <span className="hm-thumb" aria-hidden>
      <span className="hm-placeholder">
        <span className="hm-placeholder-shape" style={{ aspectRatio: `${String(w)} / ${String(h)}`, width: w >= h ? '58%' : undefined, height: w < h ? '70%' : undefined }} />
        <span className="hm-placeholder-word">{MODE_LABEL[design.mode]} · {aspect}</span>
      </span>
    </span>
  );
}

function StarGlyph({ filled }: { readonly filled: boolean }): React.JSX.Element {
  return (
    <svg aria-hidden width={15} height={15} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round">
      <path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" />
    </svg>
  );
}

/** Drawn again only when its own design changes, so typing in the search never redraws every card. */
type CardAction = 'copy' | 'star' | 'bin' | 'move';

const Card = memo(function Card({ design, now, labels, canFile, onRename, onAct }: {
  readonly design: LibraryDesign;
  readonly now: number;
  readonly labels: boolean;
  readonly canFile: boolean;
  readonly onRename: (design: LibraryDesign) => void;
  readonly onAct: (design: LibraryDesign, action: CardAction) => Promise<void>;
}): React.JSX.Element {
  const meta = useId();
  return (
    <li className="lib-item" data-library-card={design.key} data-library-name={design.name}>
      <a href={design.href} className="hm-card lib-card" aria-label={design.name} aria-describedby={meta} data-library-open>
        <Picture design={design} />
        <span className="hm-card-name">
          {design.starred && <span className="lib-star" data-library-starred><StarGlyph filled /></span>}
          <span className="lib-name">{design.name}</span>
        </span>
        <span id={meta} className="hm-card-meta">
          {design.starred && <span className="sr-only">Starred.</span>}
          <span>edited {ago(design.at, now)}</span>
          {design.mine
            ? labels && design.where !== null && <span className={`hm-where hm-where--${design.where}`} data-where={design.where}>{WHERE_WORDS[design.where]}</span>
            : <span>Shared by {design.ownerName}</span>}
          {design.viewOnly && <span className="hm-where">View and comment</span>}
        </span>
      </a>
      <CardMenu design={design} canFile={canFile} onRename={onRename} onAct={onAct} />
    </li>
  );
});

function MoreGlyph(): React.JSX.Element {
  return (
    <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="currentColor">
      <circle cx="5.5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="18.5" cy="12" r="1.7" />
    </svg>
  );
}

/**
 * A card's menu: a button named for the design, and a menu of what can be
 * done without opening it. The arrows move, Home and End jump, Escape
 * closes it and focus goes back to the button; Tab or a press elsewhere
 * closes it too.
 */
function CardMenu({ design, canFile, onRename, onAct }: {
  readonly design: LibraryDesign;
  readonly canFile: boolean;
  readonly onRename: (design: LibraryDesign) => void;
  readonly onAct: (design: LibraryDesign, action: CardAction) => Promise<void>;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  }, []);

  // Opens towards the side with room: a card in a phone's left column has too little to its left.
  const [start, setStart] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    const rect = button.current?.getBoundingClientRect();
    const width = menu.current?.offsetWidth ?? 0;
    setStart(rect !== undefined && rect.right - width < 8);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target !== null && (menu.current?.contains(target) === true || button.current?.contains(target) === true)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => { document.removeEventListener('pointerdown', away, true); };
  }, [open]);

  const onKey = (event: React.KeyboardEvent): void => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const move = (to: number): void => { event.preventDefault(); items[(to + items.length) % items.length]?.focus(); };
    if (event.key === 'Escape') { event.preventDefault(); close(true); }
    else if (event.key === 'Tab') close(false);
    else if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(items.length - 1);
  };

  const run = (action: CardAction): void => {
    close(true);
    setBusy(true);
    void onAct(design, action).finally(() => { setBusy(false); });
  };

  return (
    <div className="lib-menu-wrap">
      <button
        ref={button}
        type="button"
        className="lib-menu-button"
        aria-label={`More for ${design.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={busy}
        data-library-menu-button
        onClick={() => { setOpen((o) => !o); }}
        onKeyDown={(event) => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setOpen(true); } }}
      >
        <MoreGlyph />
      </button>
      {open && (
        <div ref={menu} id={menuId} role="menu" aria-label={design.name} className={`ui-menu glass lib-menu${start ? ' lib-menu--start' : ''}`} onKeyDown={onKey} data-library-menu>
          <a role="menuitem" className="ui-menu-item lib-menu-item" href={design.href} data-library-action="open">Open</a>
          {design.mine && (
            <>
              <button type="button" role="menuitem" className="ui-menu-item lib-menu-item" data-library-action="rename" onClick={() => { close(true); onRename(design); }}>Rename…</button>
              <button type="button" role="menuitem" className="ui-menu-item lib-menu-item" data-library-action="copy" onClick={() => { run('copy'); }}>Make a copy</button>
              <button type="button" role="menuitem" className="ui-menu-item lib-menu-item" data-library-action="star" onClick={() => { run('star'); }}>{design.starred ? 'Remove star' : 'Star'}</button>
              {canFile && <button type="button" role="menuitem" className="ui-menu-item lib-menu-item" data-library-action="move" onClick={() => { close(false); void onAct(design, 'move'); }}>Move to folder…</button>}
              <div role="separator" className="ui-menu-rule lib-menu-rule" />
              <button type="button" role="menuitem" className="ui-menu-item lib-menu-item" data-danger="" data-library-action="bin" onClick={() => { run('bin'); }}>Move to Bin</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Rename ────────────────────────────────────────────────────────────── */

function RenameDialog({ design, onClose, onSaved }: {
  readonly design: LibraryDesign;
  readonly onClose: () => void;
  readonly onSaved: (name: string) => void;
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const noteId = useId();
  const [draft, setDraft] = useState(design.name);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useDialogFocus(box, { onEscape: onClose });
  useEffect(() => { field.current?.select(); field.current?.focus(); }, []);

  const save = (event: React.FormEvent): void => {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    void renameDesign(design, draft).then((result) => {
      if (result.ok) { onSaved(result.value); return; }
      setProblem(result.message);
      setBusy(false);
    });
  };

  return (
    <div className="scrim fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-4" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={noteId}
        data-library-rename
        className="glass ui-dialog w-full max-w-[440px] rounded-t-2xl p-5 text-ink sm:rounded-2xl sm:p-6"
      >
        <h2 id={titleId} className="ui-dialog-title text-[18px]">Rename design</h2>
        <p id={noteId} className="mt-1.5 text-[14px] text-ink-muted">Up to {MAX_NAME} characters. It changes wherever the design is saved.</p>
        <form onSubmit={save} className="mt-4 flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
            Name
            <input
              ref={field}
              className="ui-field px-3 py-2.5 text-[15px] font-normal"
              value={draft}
              maxLength={MAX_NAME}
              onChange={(event) => { setDraft(event.target.value); }}
              data-library-rename-field
            />
          </label>
          {problem !== null && <p role="alert" className="text-[14px] font-semibold text-danger">{problem}</p>}
          <div className="ui-dialog-foot">
            <button type="button" className="ui-btn ui-btn--secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="ui-btn ui-btn--primary" disabled={busy} data-library-rename-save>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
