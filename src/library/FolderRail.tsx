import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { BottomSheet } from '@/ui/mobile/BottomSheet';
import { ConfirmDialog } from '@/ui/shell/ConfirmDialog';
import { useLayout } from '@/ui/shell/useLayout';
import {
  FOLDER_NAME_MAX, peopleWords, sortFolders, teamFoldersNote,
  type Folder, type FolderSpace, type FolderView, type FoldersAnswer,
} from './folderRules';
import { useFolders } from './folders';

/**
 * The folders beside the designs library (D-224): "My folders" and, on the
 * Team plan, "Team folders", each with "No folder" first and then the
 * folders by name, with how many designs each holds.
 *
 * On a computer a rail down the left; on a phone one button ("Folder: All
 * designs") that opens the same list in a sheet. Choosing a folder only
 * narrows what the library shows; Recent and All designs show every design
 * whatever its folder.
 *
 * Keyboard: the arrows (and Home, End) move between the folders; Enter or
 * Space shows one; F2 renames the focused folder and Delete deletes it, where
 * the person may; each folder's "More" button opens Rename and Delete as a
 * menu. A new or renamed folder's name is typed in place: Enter keeps it,
 * Escape gives it up.
 */

export type FolderCountsProp = {
  readonly byFolder: ReadonlyMap<string, number>;
  readonly noFolder: { readonly personal: number; readonly team: number };
};

type Props = {
  readonly view: FolderView;
  readonly onView: (view: FolderView) => void;
  /** How many designs each folder holds, from the designs the library has (`folderCounts`). Without it, from the account's filings alone. */
  readonly counts?: FolderCountsProp | undefined;
  /** `rail` on a computer, `picker` on a phone; by the screen when not given. */
  readonly layout?: 'rail' | 'picker';
};

const ALL_LABEL = 'All designs';

/** What the chosen view is called, for the phone's button. */
export function viewLabel(view: FolderView, data: FoldersAnswer | null): string {
  if (view === null) return ALL_LABEL;
  if (view.folderId === null) return view.space === 'personal' ? 'My designs in no folder' : 'Team designs in no folder';
  const list = view.space === 'personal' ? data?.personal.folders : data?.team?.folders;
  return list?.find((f) => f.id === view.folderId)?.name ?? ALL_LABEL;
}

const sameView = (a: FolderView, b: FolderView): boolean =>
  a === null || b === null ? a === b : a.space === b.space && a.folderId === b.folderId;

export function FolderRail({ view, onView, counts, layout }: Props): React.JSX.Element {
  const screen = useLayout();
  const mode = layout ?? (screen === 'phone' ? 'picker' : 'rail');
  const data = useFolders((s) => s.data);
  const [sheet, setSheet] = useState(false);

  if (mode === 'picker') {
    return (
      <div className="flex items-center gap-2" data-folder-picker>
        <button
          type="button"
          className="ui-chip ui-chip--pick inline-flex min-h-11 max-w-full items-center gap-2 px-4 text-[14px]"
          aria-haspopup="dialog"
          aria-expanded={sheet}
          onClick={() => { setSheet(true); }}
        >
          <FolderGlyph />
          <span className="truncate"><span className="text-ink-muted">Folder: </span>{viewLabel(view, data)}</span>
          <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 4.5 6 7.5 9 4.5" /></svg>
        </button>
        {sheet ? (
          <BottomSheet title="Folders" tall onClose={() => { setSheet(false); }}>
            <FolderList view={view} onView={(next) => { onView(next); setSheet(false); }} counts={counts} touch />
          </BottomSheet>
        ) : null}
      </div>
    );
  }
  return (
    <nav aria-label="Folders" className="w-full" data-folder-rail>
      <FolderList view={view} onView={onView} counts={counts} touch={screen !== 'desktop'} />
    </nav>
  );
}

function FolderGlyph({ size = 16 }: { readonly size?: number }): React.JSX.Element {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
    </svg>
  );
}

type Editing = { readonly space: FolderSpace; readonly id: string | null; readonly name: string } | null;

/** The list itself, the same in the rail and the phone's sheet. */
function FolderList({ view, onView, counts, touch }: Props & { readonly touch: boolean }): React.JSX.Element {
  const data = useFolders((s) => s.data);
  const status = useFolders((s) => s.status);
  const problem = useFolders((s) => s.problem);
  const load = useFolders((s) => s.load);
  const remove = useFolders((s) => s.remove);
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<{ readonly folder: Folder; readonly space: FolderSpace } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const countOf = (space: FolderSpace, folderId: string | null): number | null => {
    if (counts !== undefined) return folderId === null ? counts.noFolder[space] : counts.byFolder.get(folderId) ?? 0;
    if (folderId === null || data === null) return null;
    const items = space === 'personal' ? data.personal.items : data.team?.items ?? [];
    return items.filter((i) => i.folderId === folderId).length;
  };

  /** Arrow keys move between the options, as in a list. */
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement;
    if (!target.matches('[data-folder-option]')) return;
    const options = [...(list.current?.querySelectorAll<HTMLElement>('[data-folder-option]') ?? [])];
    const at = options.indexOf(target);
    const go = (i: number): void => { event.preventDefault(); options[Math.max(0, Math.min(options.length - 1, i))]?.focus(); };
    if (event.key === 'ArrowDown') go(at + 1);
    else if (event.key === 'ArrowUp') go(at - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(options.length - 1);
    else if (event.key === 'F2' || event.key === 'Delete') {
      const id = target.dataset['folderId'];
      const space = target.dataset['space'] as FolderSpace | undefined;
      if (id === undefined || space === undefined || !mayManage(data, space)) return;
      const folder = (space === 'personal' ? data?.personal.folders : data?.team?.folders)?.find((f) => f.id === id);
      if (folder === undefined) return;
      event.preventDefault();
      if (event.key === 'F2') setEditing({ space, id, name: folder.name });
      else setDeleting({ folder, space });
    }
  };

  const row = touch ? 'min-h-11 text-[15px]' : 'min-h-8 text-[13px]';
  const option = (space: FolderSpace | null, folderId: string | null, label: string, count: number | null, extra?: React.ReactNode): React.JSX.Element => {
    const mine: FolderView = space === null ? null : { space, folderId };
    const on = sameView(view, mine);
    return (
      <li key={`${space ?? 'all'}-${folderId ?? 'none'}`} className="group flex items-center gap-1">
        <button
          type="button"
          data-folder-option
          {...(folderId !== null ? { 'data-folder-id': folderId } : {})}
          {...(space !== null ? { 'data-space': space } : {})}
          aria-current={on ? 'true' : undefined}
          onClick={() => { onView(mine); }}
          className={`ui-menu-item flex min-w-0 flex-1 items-center gap-2 px-2.5 text-left outline-offset-[-2px] hover:bg-sunk ${row} ${on ? 'bg-sunk font-semibold text-ink' : 'text-ink-muted'}`}
        >
          {folderId === null && space !== null ? <span aria-hidden className="inline-block size-4 shrink-0" /> : <FolderGlyph />}
          <span className="min-w-0 flex-1 truncate">{label}</span>
          {/* Read as "Clients 3 designs": the words shown, then how many (WCAG 2.5.3). */}
          {count !== null ? <span className="shrink-0 tabular-nums text-ink-faint text-[12px]">{count}<span className="sr-only">{count === 1 ? ' design' : ' designs'}</span></span> : null}
        </button>
        {extra}
      </li>
    );
  };

  if (data === null) {
    return (
      <div className="px-2 py-3 text-[13px] text-ink-muted" role="status">
        {status === 'failed' ? (
          <>
            <p>{problem ?? 'Your folders could not be read.'}</p>
            <button type="button" className="ui-btn ui-btn--secondary mt-2 min-h-8 px-3 text-[12.5px]" onClick={() => { void load(); }}>Try again</button>
          </>
        ) : 'Reading your folders…'}
      </div>
    );
  }

  const section = (space: FolderSpace, title: string, folders: readonly Folder[], manage: boolean, sub: React.ReactNode): React.JSX.Element => (
    <FolderSection
      key={space}
      space={space}
      title={title}
      sub={sub}
      manage={manage}
      touch={touch}
      editing={editing?.space === space ? editing : null}
      onEdit={setEditing}
      onNote={setNote}
      onCreated={(folder) => { onView({ space, folderId: folder.id }); }}
    >
      {option(space, null, 'No folder', countOf(space, null))}
      {sortFolders(folders).map((folder) => (editing?.space === space && editing.id === folder.id ? (
        <li key={folder.id}>
          <NameField space={space} id={folder.id} initial={folder.name} touch={touch} onDone={(message) => { setEditing(null); setNote(message); }} />
        </li>
      ) : option(space, folder.id, folder.name, countOf(space, folder.id), manage ? (
        <FolderMenu
          name={folder.name}
          touch={touch}
          onRename={() => { setEditing({ space, id: folder.id, name: folder.name }); }}
          onDelete={() => { setDeleting({ folder, space }); }}
        />
      ) : null)))}
    </FolderSection>
  );

  const team = data.team;
  const teamNote = team === null ? null : teamFoldersNote(team.role, team.active);
  return (
    <div ref={list} onKeyDown={onKeyDown} className="flex flex-col gap-4">
      <ul className="flex flex-col">{option(null, null, ALL_LABEL, null)}</ul>
      {section('personal', 'My folders', data.personal.folders, true, null)}
      {team !== null ? section('team', 'Team folders', team.folders, team.canManage, (
        <>
          <p className="px-2.5 text-[12px] text-ink-faint">{team.name} · {peopleWords(team.people)}</p>
          {teamNote !== null ? <p className="px-2.5 text-[12px] text-ink-faint" data-team-folders-note>{teamNote}</p> : null}
        </>
      )) : null}
      <p role="status" aria-live="polite" className={note === null ? 'sr-only' : 'px-2.5 text-[12.5px] text-ink-muted'}>{note ?? ''}</p>
      {deleting !== null ? (
        <ConfirmDialog
          title={`Delete “${deleting.folder.name}”?`}
          testId="delete-folder"
          onCancel={() => { setDeleting(null); }}
          choices={[
            { label: 'Keep folder', onSelect: () => { setDeleting(null); } },
            {
              label: 'Delete folder',
              danger: true,
              onSelect: () => {
                const { folder, space } = deleting;
                setDeleting(null);
                void remove(folder.id).then((failed) => {
                  if (failed !== null) { setNote(failed); return; }
                  setNote(`Deleted “${folder.name}”. Its designs are in No folder.`);
                  if (view !== null && view.folderId === folder.id) onView({ space, folderId: null });
                });
              },
            },
          ]}
        >
          <p>
            {(() => {
              const n = countOf(deleting.space, deleting.folder.id) ?? 0;
              const what = n === 0 ? 'It is empty.' : `Its ${n === 1 ? 'design goes' : `${String(n)} designs go`} back to No folder.`;
              return `${what} No design is deleted.`;
            })()}
          </p>
          {deleting.space === 'team' ? <p>It goes for everyone on the team.</p> : null}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function mayManage(data: FoldersAnswer | null, space: FolderSpace): boolean {
  return space === 'personal' ? data !== null : data?.team?.canManage === true;
}

function FolderSection({ space, title, sub, manage, touch, editing, onEdit, onNote, onCreated, children }: {
  readonly space: FolderSpace;
  readonly title: string;
  readonly sub: React.ReactNode;
  readonly manage: boolean;
  readonly touch: boolean;
  readonly editing: Editing;
  readonly onEdit: (editing: Editing) => void;
  readonly onNote: (note: string | null) => void;
  readonly onCreated: (folder: Folder) => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} data-folder-section={space}>
      <div className="flex items-center gap-1 px-2.5 pb-1">
        <h2 id={headingId} className="ui-overline min-w-0 flex-1">{title}</h2>
        {manage ? (
          <button
            type="button"
            className={`ui-iconbtn shrink-0 ${touch ? 'size-11' : 'size-7'}`}
            aria-label={`New folder in ${title}`}
            title="New folder"
            onClick={() => { onEdit({ space, id: null, name: '' }); }}
          >
            <svg aria-hidden width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M6 2v8M2 6h8" /></svg>
          </button>
        ) : null}
      </div>
      {sub}
      <ul className="mt-1 flex flex-col">
        {children}
        {editing !== null && editing.id === null ? (
          <li>
            <NameField
              space={space}
              id={null}
              initial=""
              touch={touch}
              onDone={(message, folder) => {
                onEdit(null);
                onNote(message);
                if (folder !== undefined) onCreated(folder);
              }}
            />
          </li>
        ) : null}
      </ul>
    </section>
  );
}

/** A folder's name, typed in place: a new folder's or a renamed one's. */
function NameField({ space, id, initial, touch, onDone }: {
  readonly space: FolderSpace;
  readonly id: string | null;
  readonly initial: string;
  readonly touch: boolean;
  readonly onDone: (message: string | null, folder?: Folder) => void;
}): React.JSX.Element {
  const create = useFolders((s) => s.create);
  const rename = useFolders((s) => s.rename);
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const errorId = useId();
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);

  const finish = async (): Promise<void> => {
    if (busy) return;
    const typed = name.trim();
    if (id !== null && typed === initial) { onDone(null); return; }
    if (id === null && typed === '') { onDone(null); return; }
    setBusy(true);
    if (id === null) {
      const made = await create(space, typed);
      setBusy(false);
      if (made.folder === null) { setError(made.problem); field.current?.focus(); return; }
      onDone(`Made “${made.folder.name}”.`, made.folder);
    } else {
      const failed = await rename(id, typed);
      setBusy(false);
      if (failed !== null) { setError(failed); field.current?.focus(); return; }
      onDone(`Renamed to “${typed}”.`);
    }
  };

  return (
    <div className="px-1 py-1">
      <input
        ref={field}
        className={`ui-field w-full px-2 ${touch ? 'min-h-11 text-[16px]' : 'h-8 text-[13px]'}`}
        value={name}
        maxLength={FOLDER_NAME_MAX * 2}
        aria-label={id === null ? 'New folder’s name' : 'Folder’s new name'}
        aria-invalid={error !== null}
        {...(error !== null ? { 'aria-describedby': errorId } : {})}
        placeholder="Folder name"
        disabled={busy}
        onChange={(event) => { setName(event.target.value); setError(null); }}
        onKeyDown={(event) => {
          // The name's own keys: never the list's arrows, nor the library's shortcuts.
          event.stopPropagation();
          if (event.key === 'Enter') { event.preventDefault(); void finish(); }
          if (event.key === 'Escape') { event.preventDefault(); onDone(null); }
        }}
        onBlur={(event) => {
          // Leaving the field keeps the name, unless focus went to the error's own words.
          if (event.relatedTarget === null || !event.currentTarget.parentElement?.contains(event.relatedTarget)) void finish();
        }}
      />
      {error !== null ? <p id={errorId} role="alert" className="mt-1 px-1 text-[12px] text-danger">{error}</p> : (
        <p className="mt-1 px-1 text-[11.5px] text-ink-faint">Enter to keep it, Escape to cancel.</p>
      )}
    </div>
  );
}

/** A folder's "More" button: Rename and Delete, as a menu. */
function FolderMenu({ name, touch, onRename, onDelete }: {
  readonly name: string;
  readonly touch: boolean;
  readonly onRename: () => void;
  readonly onDelete: () => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return undefined;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (event: PointerEvent): void => {
      if (!menu.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', away, true);
    return () => { window.removeEventListener('pointerdown', away, true); };
  }, [open]);

  const choose = (run: () => void): void => { setOpen(false); run(); };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    event.stopPropagation();
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      setOpen(false);
      button.current?.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = (at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      items[event.key === 'Home' ? 0 : items.length - 1]?.focus();
    }
  };

  const item = `ui-menu-item flex w-full items-center px-3 text-left outline-offset-[-2px] hover:bg-sunk focus:bg-sunk ${touch ? 'min-h-11 text-[15px]' : 'min-h-8 text-[13px]'}`;
  return (
    <div className="relative shrink-0">
      <button
        ref={button}
        type="button"
        className={`ui-iconbtn ${touch ? 'size-11' : 'size-7 opacity-70 group-hover:opacity-100 focus-visible:opacity-100'}`}
        aria-label={`More for “${name}”`}
        aria-haspopup="menu"
        aria-expanded={open}
        {...(open ? { 'aria-controls': menuId } : {})}
        onClick={() => { setOpen((was) => !was); }}
      >
        <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>
      </button>
      {open ? (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={`“${name}”`}
          onKeyDown={onKeyDown}
          className="glass ui-menu absolute right-0 top-full z-40 mt-1 flex w-40 flex-col p-1 shadow-lg"
        >
          <button type="button" role="menuitem" tabIndex={-1} className={item} onClick={() => { choose(onRename); }}>Rename</button>
          <button type="button" role="menuitem" tabIndex={-1} data-danger className={`${item} text-danger`} onClick={() => { choose(onDelete); }}>Delete…</button>
        </div>
      ) : null}
    </div>
  );
}
