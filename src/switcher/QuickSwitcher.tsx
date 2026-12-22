import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { TeamDesignSummary } from '@/cloud/teamDesigns';
import type { HomeDesign } from '@/home/designs';
import { ago } from '@/home/time';
import { WHERE_WORDS } from '@/home/where';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { activeIndex, moveActive, switcherGroups, type SearchEntry, type SwitcherGroup } from './search';
import { useSwitcherDesigns, type SwitcherDesigns } from './useSwitcherDesigns';

/**
 * The quick switcher (D-222): Ctrl+K, or ⌘K on a Mac, in the studio and on
 * the site's signed-in pages. One box: type part of a design's name and
 * press Enter. With nothing typed it lists the designs worked on most
 * recently, then the team's shared designs, then a few things to do (new
 * image, new video, open a design file, Home, All designs, the Inbox).
 *
 * The box is a combobox and the list its listbox: focus stays in the box,
 * and the option in hand is named by `aria-activedescendant`. ↑ ↓ move,
 * Page Up and Page Down move five, Home and End go to the first and the last
 * (in an empty box; with words typed they move along the words, so
 * Ctrl+Home and Ctrl+End do it instead), Enter opens, Escape closes, and focus
 * goes back to where it was (useDialogFocus).
 *
 * What opening means is the page's own (`openDesign`, `openShared`, each
 * action's `run`): the studio opens a design in place after saving the open
 * one; the site goes to the studio by the design's address.
 */

export type SwitcherAction = SearchEntry & {
  readonly hint?: string;
  readonly icon: IconName;
  readonly run: () => void;
};

export type SwitcherProps = {
  /** The design open now, in the studio. */
  readonly currentId?: string | null;
  /** Its name as it is on screen, which may not be saved yet. */
  readonly currentName?: string;
  /** Opens one of the person's designs; resolves with words to say if it could not. */
  readonly openDesign: (design: HomeDesign, facts: SwitcherDesigns) => Promise<string | null>;
  /** Opens a design shared with the team; resolves with words to say if it could not. */
  readonly openShared: (design: TeamDesignSummary) => Promise<string | null>;
  readonly actions: readonly SwitcherAction[];
  readonly onClose: () => void;
};

type DesignEntry = SearchEntry & { readonly kind: 'design'; readonly design: HomeDesign };
type SharedEntry = SearchEntry & { readonly kind: 'shared'; readonly design: TeamDesignSummary };
type ActionEntry = SwitcherAction & { readonly kind: 'action' };
type Entry = DesignEntry | SharedEntry | ActionEntry;

export default function QuickSwitcher({ currentId = null, currentName, openDesign, openShared, actions, onClose }: SwitcherProps): React.JSX.Element {
  const facts = useSwitcherDesigns();
  const [query, setQuery] = useState('');
  /** The option in hand, by what it is (its kind and key), so it stays put as the account's designs arrive. */
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const listId = useId();
  const titleId = useId();
  useDialogFocus(box, { onEscape: onClose });
  // Into the box once the window has noted where focus was, so it goes back there on closing.
  useEffect(() => { field.current?.focus({ preventScroll: true }); }, []);

  const lists = useMemo(() => ({
    designs: (facts.designs ?? []).map((design): DesignEntry => ({
      kind: 'design',
      key: design.id,
      // The open design by the name on screen: a rename typed a moment ago may not be saved yet.
      name: design.id === currentId && currentName !== undefined ? currentName : design.name,
      at: design.at,
      design,
    })),
    shared: (facts.shared.state === 'ready' ? facts.shared.designs : []).map((design): SharedEntry => ({
      kind: 'shared',
      key: `${design.ownerId}.${design.projectId}`,
      name: design.name,
      at: design.updatedAt,
      // Found by who shared it, too.
      keywords: [design.ownerName],
      design,
    })),
    actions: actions.map((action): ActionEntry => ({ ...action, kind: 'action' })),
  }), [facts.designs, facts.shared, actions, currentId, currentName]);

  const groups = useMemo(() => switcherGroups<Entry, Entry, Entry>(lists, query, currentId), [lists, query, currentId]);
  const flat = useMemo(() => groups.flatMap((group) => group.entries), [groups]);
  const keys = useMemo(() => flat.map(entryKey), [flat]);
  const index = activeIndex(keys, activeKey);
  const optionId = (i: number): string => `${listId}-o${String(i)}`;

  // The option in hand stays in view as the arrows move it.
  useEffect(() => {
    if (index < 0) return;
    document.getElementById(`${listId}-o${String(index)}`)?.scrollIntoView({ block: 'nearest' });
  }, [index, listId]);

  const choose = (entry: Entry): void => {
    if (busy !== null) return;
    setProblem(null);
    if (entry.kind === 'action') {
      onClose();
      entry.run();
      return;
    }
    if (entry.kind === 'design' && entry.design.id === currentId) { onClose(); return; }
    setBusy(entry.name);
    const opening = entry.kind === 'design' ? openDesign(entry.design, facts) : openShared(entry.design);
    void opening
      .then((failed) => {
        if (failed === null) { onClose(); return; }
        setProblem(failed);
        setBusy(null);
        field.current?.focus();
      })
      .catch((error: unknown) => {
        console.error('Could not open that design.', error);
        setProblem('Could not open that design. Try again.');
        setBusy(null);
      });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      const entry = flat[index];
      if (entry !== undefined) choose(entry);
      return;
    }
    // Home and End move along the words typed, as in any box; in an empty one, or with Ctrl, they move the list.
    if ((event.key === 'Home' || event.key === 'End') && query.length > 0 && !event.ctrlKey && !event.metaKey) return;
    if (event.altKey || event.shiftKey) return;
    const next = moveActive(event.key, index, flat.length);
    if (next === null) return;
    event.preventDefault();
    setActiveKey(keys[next] ?? null);
  };

  const status = busy !== null
    ? `Opening “${busy}”…`
    : facts.designs === null
      ? 'Reading your designs…'
      : query.trim().length > 0 && flat.length === 0
        ? `Nothing matches “${query.trim()}”.`
        : resultWords(groups);

  let at = -1;
  return createPortal(
    <div
      className="scrim fixed inset-0 z-[56] flex items-start justify-center px-3 pt-3 sm:px-6 sm:pt-[12vh]"
      data-switcher-scrim
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-switcher
        aria-busy={busy !== null}
        className="glass ui-dialog flex max-h-[min(560px,calc(100%-12px))] w-[600px] max-w-full flex-col overflow-hidden text-ink"
      >
        <h2 id={titleId} className="sr-only">Find a design</h2>
        <div className="flex items-center gap-2 border-b border-edge px-4">
          <SearchGlyph />
          <input
            ref={field}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={index >= 0 ? optionId(index) : undefined}
            aria-label="Find a design, or something to do"
            aria-describedby={`${listId}-status`}
            placeholder="Search designs and actions"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="go"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActiveKey(null); setProblem(null); }}
            onKeyDown={onKeyDown}
            data-switcher-input
            className="min-h-13 min-w-0 flex-1 bg-transparent py-3 text-[15px] text-ink outline-none placeholder:text-ink-faint"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Find a design"
            title="Close (Esc)"
            className="ui-btn ui-btn--quiet ui-btn--sm shrink-0 pointer-coarse:ui-close"
            data-switcher-close
          >
            <span className="pointer-coarse:hidden">Esc</span>
            <span className="hidden pointer-coarse:inline">Close</span>
          </button>
        </div>

        {problem !== null && <p role="alert" className="px-4 pt-2.5 text-[12.5px] text-danger" data-switcher-problem>{problem}</p>}
        {facts.away && <p className="px-4 pt-2.5 text-[12px] text-ink-muted" data-switcher-away>You’re offline. Designs kept only in your account, and your team’s, show here once you’re back online.</p>}

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          <div role="listbox" id={listId} aria-label="Designs and things to do" data-switcher-list>
            {groups.map((group) => (
              <div key={group.id} role="group" aria-labelledby={`${listId}-${group.id}`} className="mb-1.5 last:mb-0" data-switcher-group={group.id}>
                <div id={`${listId}-${group.id}`} role="presentation" className="ui-overline px-2.5 pt-2 pb-1">{group.label}</div>
                {group.entries.map((entry) => {
                  at += 1;
                  const i = at;
                  const on = i === index;
                  return (
                    <div
                      key={`${entry.kind}:${entry.key}`}
                      id={optionId(i)}
                      role="option"
                      aria-selected={on}
                      data-switcher-option={entry.kind === 'action' ? entry.key : entry.name}
                      data-switcher-kind={entry.kind}
                      // Keeps focus in the box: a press chooses without taking it.
                      onPointerDown={(event) => { event.preventDefault(); }}
                      onPointerMove={() => { if (!on) setActiveKey(keys[i] ?? null); }}
                      onClick={() => { choose(entry); }}
                      className={`ui-menu-item flex min-h-11 cursor-pointer items-center gap-3 px-2.5 py-1.5 ${on ? 'bg-sunk' : ''}`}
                    >
                      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[8px] border border-edge text-ink-muted">
                        <Glyph name={entry.kind === 'action' ? entry.icon : entry.kind === 'shared' ? 'team' : entry.design.summary?.mode === 'motionAd' ? 'video' : 'image'} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-medium">{entry.name}</span>
                        <span className="block truncate text-[11.5px] text-ink-muted">{detail(entry, { currentId, labels: facts.labels, account: facts.account?.id ?? null, now })}</span>
                      </span>
                      {on && <span aria-hidden className="hidden shrink-0 text-[11px] text-ink-faint pointer-fine:inline">{entry.kind === 'action' ? 'Enter' : 'Enter to open'}</span>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {facts.designs !== null && flat.length === 0 && (
            <p className="ui-empty" data-switcher-empty>
              {query.trim().length > 0 ? `Nothing matches “${query.trim()}”. Try fewer letters, or another word from the name.` : 'No designs yet.'}
            </p>
          )}
        </div>

        {/* What the keys do, for a keyboard; a touch screen has nothing to read here. */}
        <p className="hidden border-t border-edge px-4 py-2 text-[11px] text-ink-faint pointer-fine:block" aria-hidden>
          ↑ ↓ to move · Enter to open · Esc to close
        </p>
        <p id={`${listId}-status`} role="status" className="sr-only" data-switcher-status>{status}</p>
      </div>
    </div>,
    document.body,
  );
}

/** An option's identity across the groups: a design and an action may share a key. */
function entryKey(entry: Entry): string {
  return `${entry.kind}:${entry.key}`;
}

/** "3 designs and 6 things to do", for screen readers as the list changes. */
function resultWords(groups: readonly SwitcherGroup<Entry>[]): string {
  const count = (id: string): number => groups.find((group) => group.id === id)?.entries.length ?? 0;
  const designs = count('designs') + count('shared');
  const actions = count('actions');
  const parts: string[] = [];
  if (designs > 0) parts.push(`${String(designs)} ${designs === 1 ? 'design' : 'designs'}`);
  if (actions > 0) parts.push(`${String(actions)} ${actions === 1 ? 'thing' : 'things'} to do`);
  return parts.join(' and ');
}

function detail(entry: Entry, at: { readonly currentId: string | null; readonly labels: boolean; readonly account: string | null; readonly now: number }): string {
  if (entry.kind === 'action') return entry.hint ?? '';
  if (entry.kind === 'shared') {
    const design = entry.design;
    const by = design.ownerId === at.account ? 'you' : design.ownerName;
    const threads = design.openThreads === 0 ? '' : ` · ${String(design.openThreads)} open ${design.openThreads === 1 ? 'thread' : 'threads'}`;
    return `Shared by ${by} · edited ${ago(design.updatedAt, at.now)}${threads}`;
  }
  const parts: string[] = [];
  if (entry.design.id === at.currentId) parts.push('Open now');
  parts.push(`edited ${ago(entry.design.at, at.now)}`);
  if (at.labels) parts.push(WHERE_WORDS[entry.design.where]);
  const words = parts.join(' · ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/* ── Glyphs ────────────────────────────────────────────────────────────── */

export type IconName = 'image' | 'video' | 'team' | 'file' | 'home' | 'grid' | 'inbox' | 'manage';

function SearchGlyph(): React.JSX.Element {
  return (
    <svg aria-hidden width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" className="shrink-0 text-ink-muted">
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </svg>
  );
}

const PATHS: Readonly<Record<IconName, React.JSX.Element>> = {
  image: <><rect x="4" y="5" width="16" height="14" rx="2" /><path d="m4 16 4.5-4.5 4 4 2.5-2.5L20 18" /><circle cx="15.5" cy="9.5" r="1.3" /></>,
  video: <><rect x="3.5" y="6" width="12.5" height="12" rx="2" /><path d="m16 10.5 4.5-2.5v8l-4.5-2.5" /></>,
  team: <><circle cx="9" cy="9" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><circle cx="16.5" cy="8.5" r="2.4" /><path d="M16 13.2a4.6 4.6 0 0 1 4.5 4.8" /></>,
  file: <><path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5A.5.5 0 0 1 6.5 20V4a.5.5 0 0 1 .5-.5Z" /><path d="M14 3.5V8h4" /></>,
  home: <><path d="M4 11.5 12 5l8 6.5" /><path d="M6.5 10v9.5h11V10" /></>,
  grid: <><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>,
  inbox: <><path d="M4 13.5 6.5 5h11l2.5 8.5V19H4Z" /><path d="M4 13.5h4.5a3.5 3.5 0 0 0 7 0H20" /></>,
  manage: <><path d="M5 7h14M5 12h14M5 17h9" /></>,
};

function Glyph({ name }: { readonly name: IconName }): React.JSX.Element {
  return (
    <svg aria-hidden width={17} height={17} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      {PATHS[name]}
    </svg>
  );
}
