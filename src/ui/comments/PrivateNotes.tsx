import { useCallback, useId, useState } from 'react';
import { requestSignIn } from '@/account/signIn';
import { planPlace } from '@/account/planPlace';
import { useCloudAccount } from '@/cloud/sync';
import { canEditTeamDesign, pinWords } from '@/cloud/teamDesigns';
import { useTeam, useTeamLink } from '@/cloud/teamLinks';
import type { PrivateNote } from '@/persist/notes';
import { useEditor } from '@/state/store';
import { Icon } from '@/ui/mobile/Icon';
import { saveAndLeave } from '@/ui/shell/reload';
import { shareOpenProject } from '@/ui/team/TeamDesignsHost';
import { Composer, SHARE_HINT, ago, usePins, type Pin } from './commentParts';
import { NOT_KEPT, useNotes } from './notesState';

/**
 * Private notes (D-210): the owner, "I cannot add a comment to a design that
 * is not shared. Enable comments on all designs in case I need to add
 * comments to track something."
 *
 * On a design that is not shared, the Comments panel holds notes kept on
 * this device only: written, pinned to the moment on screen, edited,
 * resolved and deleted as comments are, with no replies and no @mentions.
 * The notice at the top says who can see them, and its Share does what the
 * top bar's Share does, or, for someone who cannot share yet, signs them in
 * or shows them their team.
 *
 * On a shared design the box asks "Who can see this": Team (the default,
 * every time the panel opens) posts a team comment; Only me keeps a note
 * here, never sent, listed among the comments with a lock and "Only you".
 */

/** What Share in the notice does for this person now, or null where there is nothing to do (someone else's design). */
function useShareAction(): (() => void) | null {
  const account = useCloudAccount();
  const projectId = useEditor((s) => s.project.id);
  const link = useTeamLink(projectId);
  const { team } = useTeam();
  const leave = useCallback((url: string) => { saveAndLeave(useEditor.getState().project, url); }, []);
  if (account === null) {
    return () => {
      void requestSignIn({ leave, title: 'Sign in to share', note: 'Sign in, then share this design with your team. Your projects stay on this device either way.' });
    };
  }
  // A design someone else shared that is no longer shared with this person: not theirs to share.
  if (link !== null && link.ownerId !== account) return null;
  if (team !== null && team.active && canEditTeamDesign(team.role, false)) {
    return () => { void shareOpenProject(); };
  }
  // No team, an ended licence, or a role that cannot share: the team page says which, and what to do.
  return () => { leave(planPlace('team', team?.role ?? null)); };
}

/** The panel's body on a design that is not shared. */
export function NotesBody(): React.JSX.Element {
  const notes = useNotes((s) => s.notes);
  const unavailable = useNotes((s) => s.unavailable);
  const showResolved = useNotes((s) => s.showResolved);
  const setShowResolved = useNotes((s) => s.setShowResolved);
  const add = useNotes((s) => s.add);
  const [said, setSaid] = useState('');
  const { here, jump } = usePins(setSaid);
  const share = useShareAction();
  const toggleId = useId();

  if (notes === null) return <p className="ui-empty" role="status">Reading your notes…</p>;
  const open = notes.filter((n) => n.resolvedAt === null).length;
  const resolvedCount = notes.length - open;
  // Newest first, as comment threads are.
  const shown = notes.filter((n) => showResolved || n.resolvedAt === null).reverse();

  return (
    <div className="flex flex-col gap-3" data-private-notes>
      <div className="flex flex-col items-start gap-2 rounded-md bg-sunk px-3 py-2.5" data-notes-notice>
        <p className="m-0 text-[12px] leading-snug text-ink">Only you can see these notes, on this device. {SHARE_HINT}</p>
        {share !== null && (
          <button type="button" onClick={share} className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11" data-notes-share>
            Share
          </button>
        )}
      </div>
      <p className="sr-only" role="status" aria-live="polite">{said}</p>
      {unavailable && <p role="alert" className="m-0 text-[12px] text-danger" data-notes-unavailable>{NOT_KEPT}</p>}
      <Composer
        people={[]}
        meId=""
        mentions={false}
        label={(pin) => `New note at ${pinWords(pin.sceneIndex, pin.timeMs)}`}
        here={here}
        submitLabel="Add note"
        onSubmit={async (body, pin) => {
          const failed = await add(body, pin);
          // Kept in the page all the same: the alert above already says why it will not last.
          return failed === NOT_KEPT ? null : failed;
        }}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="tabular m-0 text-[12px] text-ink-muted" data-open-notes>
          {open === 0 ? 'No open notes' : `${String(open)} open ${open === 1 ? 'note' : 'notes'}`}
        </p>
        <label htmlFor={toggleId} className="flex min-h-11 cursor-pointer items-center gap-2 text-[12px] sm:min-h-0">
          <input id={toggleId} type="checkbox" checked={showResolved} onChange={(e) => { setShowResolved(e.target.checked); }} className="size-6 sm:size-4" data-show-resolved />
          Show resolved{resolvedCount > 0 ? ` (${String(resolvedCount)})` : ''}
        </label>
      </div>
      {shown.length === 0 && (
        <p className="ui-empty" data-notes-empty>
          {notes.length === 0 ? 'No notes yet. Each note is pinned to the scene and the moment on screen when you add it.' : 'Every note is resolved.'}
        </p>
      )}
      <NoteList notes={shown} onJump={jump} />
    </div>
  );
}

export type Who = 'team' | 'me';

/**
 * "Who can see this", over the box on a shared design (D-210): Team, chosen
 * each time the panel opens, or Only me. Two radio buttons drawn as one
 * segmented control, so the arrow keys move between them.
 */
export function Audience({ who, teamAllowed, onChange }: { who: Who; teamAllowed: boolean; onChange: (who: Who) => void }): React.JSX.Element {
  const name = useId();
  const option = (value: Who, words: string, icon: 'team' | 'lock', disabled = false): React.JSX.Element => (
    <label
      className={`relative flex min-h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-[12px] font-semibold pointer-coarse:min-h-11 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-[var(--c-accent)] ${who === value ? 'bg-panel text-ink shadow-sm' : 'text-ink-muted'} ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={who === value}
        disabled={disabled}
        onChange={() => { onChange(value); }}
        // Over the whole option, unseen: the option itself is what is pressed (and its size is the target's).
        className="absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0 disabled:cursor-not-allowed"
        data-audience={value}
      />
      <Icon name={icon} size={14} />
      {words}
    </label>
  );
  return (
    <fieldset className="m-0 flex flex-col gap-1 border-0 p-0" data-audience-choice>
      <legend className="mb-1 p-0 text-[12px] font-semibold text-ink">Who can see this</legend>
      <div className="flex gap-1 rounded-lg bg-sunk p-1">
        {option('team', 'Team', 'team', !teamAllowed)}
        {option('me', 'Only me', 'lock')}
      </div>
    </fieldset>
  );
}

function NoteList({ notes, onJump }: { notes: readonly PrivateNote[]; onJump: (pin: Pin) => void }): React.JSX.Element {
  return (
    <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Private notes">
      {notes.map((note) => <NoteItem key={note.id} note={note} onJump={onJump} />)}
    </ol>
  );
}

/** One private note; `marked` among a shared design's team comments: Only you, with a lock, on a muted background. */
export function NoteItem({ note, onJump, marked = false }: { note: PrivateNote; onJump: (pin: Pin) => void; marked?: boolean }): React.JSX.Element {
  const edit = useNotes((s) => s.edit);
  const resolve = useNotes((s) => s.resolve);
  const remove = useNotes((s) => s.remove);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const resolved = note.resolvedAt !== null;
  const pin = pinWords(note.sceneIndex, note.timeMs);
  const keepPage = (failed: string | null): void => { setProblem(failed === NOT_KEPT ? null : failed); };

  return (
    <li
      className={`ui-row flex flex-col gap-2 px-3 py-2.5 ${marked ? 'bg-sunk' : ''} ${resolved ? 'opacity-80' : ''}`}
      data-note={note.id}
      data-note-resolved={resolved ? '' : undefined}
    >
      <button
        type="button"
        onClick={() => { onJump(note); }}
        aria-label={`Go to ${pin}`}
        data-comment-pin
        className="ui-chip tabular h-7 self-start px-2.5 text-[11px] font-semibold pointer-coarse:min-h-11"
      >
        {pin}
      </button>
      <article aria-label={`Your private note, only you can see it, ${ago(note.createdAt)}`} className="rounded-md">
        <p className="m-0 flex flex-wrap items-baseline gap-x-2 text-[12px]">
          {marked ? (
            <span className="flex items-center gap-1 font-semibold text-ink" data-only-you>
              <Icon name="lock" size={12} />
              Only you
            </span>
          ) : <span className="font-semibold text-ink">Your note</span>}
          <span className="text-ink-muted">{ago(note.createdAt)}{note.editedAt !== null ? ' · edited' : ''}</span>
        </p>
        {editing ? (
          <div className="mt-1.5">
            <Composer
              people={[]}
              meId=""
              mentions={false}
              initial={note.body}
              label={() => 'Change your note'}
              here={() => ({ sceneIndex: note.sceneIndex, timeMs: note.timeMs })}
              submitLabel="Save"
              autoFocus
              onCancel={() => { setEditing(false); }}
              onSubmit={async (body) => {
                const failed = await edit(note.id, body);
                if (failed === null || failed === NOT_KEPT) { setEditing(false); return null; }
                return failed;
              }}
            />
          </div>
        ) : (
          <p className="m-0 mt-1 whitespace-pre-wrap text-[13px] leading-snug text-ink [overflow-wrap:anywhere]" data-note-body>{note.body}</p>
        )}
      </article>
      {resolved && <p className="m-0 text-[11px] text-ink-muted">Resolved.</p>}
      {problem !== null && <p role="alert" className="m-0 text-[12px] text-danger">{problem}</p>}
      {!editing && (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => { setEditing(true); }} className="ui-btn ui-btn--quiet ui-btn--sm pointer-coarse:min-h-11" aria-label="Edit your note">
            Edit
          </button>
          <button
            type="button"
            onClick={() => { void resolve(note.id, !resolved).then(keepPage); }}
            className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11"
            data-resolve-note
          >
            {resolved ? 'Reopen' : 'Resolve'}
          </button>
          {confirming ? (
            <span role="group" aria-label="Confirm deleting this note" className="flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  void remove(note.id).then((failed) => {
                    keepPage(failed);
                    setConfirming(false);
                    // The button pressed is gone: focus stays in the panel, on the box for a new note .
                    document.querySelector<HTMLElement>('[data-private-notes] [data-comment-input], [data-comments] [data-comment-input]')?.focus();
                  });
                }}
                className="ui-btn ui-btn--danger ui-btn--sm pointer-coarse:min-h-11"
                data-delete-note
              >
                Delete
              </button>
              <button type="button" onClick={() => { setConfirming(false); }} className="ui-btn ui-btn--secondary ui-btn--sm pointer-coarse:min-h-11">Keep</button>
            </span>
          ) : (
            <button type="button" onClick={() => { setConfirming(true); }} className="ui-btn ui-btn--quiet ui-btn--sm pointer-coarse:min-h-11" aria-label="Delete your note">
              Delete
            </button>
          )}
        </div>
      )}
    </li>
  );
}
