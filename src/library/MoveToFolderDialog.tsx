import { useId, useRef, useState } from 'react';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { useLayout } from '@/ui/shell/useLayout';
import {
  canFileTeamDesign, folderIndex, folderOf, peopleWords, sortFolders,
  type Folder, type FolderSpace, type TeamFolders,
} from './folderRules';
import { useFolders } from './folders';

/**
 * "Move to folder" for one design (D-224). A design can be in one of the
 * person's own folders and, while it is shared, one of the team's, so the
 * window has a choice for each: "My folders" for their own designs, "Team
 * folders" for team designs they can change (and their own, which a Team
 * folder shares).
 *
 * A design goes into a Team folder only after a second step that says who
 * will see it: the team's name and how many people are on it, and, for a
 * design not shared yet, that putting it there shares it. Nothing is sent
 * until that is confirmed.
 */

export type MoveDesign = {
  /** Whose space the design is in. */
  readonly ownerId: string;
  readonly projectId: string;
  readonly name: string;
  /** Shared with the person's team now. */
  readonly onTeam: boolean;
  /** Saved to the account (only then can it be filed); true for any team design. */
  readonly saved: boolean;
};

type Props = {
  readonly design: MoveDesign;
  readonly onClose: () => void;
  /** After a move, with words to show ("Moved to Campaigns."). */
  readonly onMoved?: (message: string) => void;
};

/** Who will see a design in a Team folder, in plain words. */
export function whoWillSee(team: Pick<TeamFolders, 'name' | 'people'>, folderName: string, designName: string, alreadyShared: boolean): { readonly title: string; readonly lines: readonly string[] } {
  const everyone = `${team.name}: ${peopleWords(team.people)}`;
  if (alreadyShared) {
    return {
      title: `Move to “${folderName}”?`,
      lines: [
        `“${designName}” is already shared with ${team.name}. In “${folderName}” it can be seen by everyone on the team (${everyone}).`,
      ],
    };
  }
  return {
    title: `Share with ${team.name}?`,
    lines: [
      `Putting “${designName}” in “${folderName}” shares it with ${team.name}. Everyone on the team will see it (${everyone}).`,
      'They can open it and comment on it. The team owner, admins and editors can change it. It stays in your account, and you can stop sharing it at any time.',
    ],
  };
}

export function MoveToFolderDialog({ design, onClose, onMoved }: Props): React.JSX.Element {
  const phone = useLayout() === 'phone';
  const data = useFolders((s) => s.data);
  const file = useFolders((s) => s.file);
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const noteId = useId();
  useDialogFocus(box, { onEscape: onClose });

  const index = folderIndex(data);
  const me = data?.me ?? '';
  const own = design.ownerId === me;
  const team = data?.team ?? null;
  const describe = { ownerId: design.ownerId, projectId: design.projectId, onTeam: design.onTeam };
  const startPersonal = folderOf(index, 'personal', describe);
  const startTeam = folderOf(index, 'team', describe);
  const [personal, setPersonal] = useState<string | null>(startPersonal);
  const [teamChoice, setTeamChoice] = useState<string | null>(startTeam);
  const [step, setStep] = useState<'choose' | 'confirm'>('choose');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const showPersonal = own;
  const teamAllowed = team !== null && team.active && canFileTeamDesign(team.role, own) && (design.onTeam || own);
  const showTeam = design.onTeam || own;
  const personalChanged = showPersonal && personal !== startPersonal;
  const teamChanged = teamAllowed && teamChoice !== startTeam;
  const teamFolder = team?.folders.find((f) => f.id === teamChoice) ?? null;

  const apply = async (): Promise<void> => {
    setBusy(true);
    setProblem(null);
    const said: string[] = [];
    if (personalChanged) {
      const failed = await file({ space: 'personal', ownerId: design.ownerId, projectId: design.projectId, folderId: personal });
      if (failed !== null) { setBusy(false); setProblem(failed); setStep('choose'); return; }
      const name = data?.personal.folders.find((f) => f.id === personal)?.name;
      said.push(name === undefined ? 'Taken out of your folders.' : `Moved to “${name}”.`);
    }
    if (teamChanged) {
      const failed = await file({
        space: 'team', ownerId: design.ownerId, projectId: design.projectId, folderId: teamChoice,
        ...(teamChoice !== null && !design.onTeam ? { share: true } : {}),
      });
      if (failed !== null) { setBusy(false); setProblem(failed); setStep('choose'); return; }
      said.push(teamFolder === null ? 'Taken out of the team’s folders.' : `In the team’s “${teamFolder.name}”${design.onTeam ? '' : ', and shared with the team'}.`);
    }
    setBusy(false);
    onMoved?.(said.join(' '));
    onClose();
  };

  const next = (): void => {
    if (!personalChanged && !teamChanged) { onClose(); return; }
    // Into a Team folder: first say who will see it.
    if (teamChanged && teamChoice !== null) { setStep('confirm'); return; }
    void apply();
  };

  const button = phone ? 'min-h-11 px-5 text-[15px]' : 'min-h-9 px-4 text-[13px]';
  const confirm = step === 'confirm' && team !== null && teamFolder !== null ? whoWillSee(team, teamFolder.name, design.name, design.onTeam) : null;

  return (
    <div className="scrim fixed inset-0 z-50 flex items-center justify-center p-4" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={noteId}
        data-move-to-folder={step}
        className="glass ui-dialog flex max-h-[90vh] w-full max-w-[460px] flex-col text-ink"
      >
        {confirm !== null ? (
          <div className="overflow-y-auto p-5 sm:p-6">
            <h2 id={titleId} className={`ui-dialog-title ${phone ? 'text-[19px]' : 'text-[17px]'}`}>{confirm.title}</h2>
            <div id={noteId} className={`mt-2 space-y-2 text-ink-muted ${phone ? 'text-[15px]' : 'text-[13px]'}`} data-who-will-see>
              {confirm.lines.map((line) => <p key={line}>{line}</p>)}
            </div>
            <div className={`mt-5 flex gap-2 ${phone ? 'flex-col' : 'flex-row-reverse flex-wrap'}`}>
              <button type="button" className={`ui-btn ui-btn--primary ${button}`} disabled={busy} onClick={() => { void apply(); }}>
                {busy ? 'Moving…' : design.onTeam ? 'Move' : 'Share and move'}
              </button>
              <button type="button" className={`ui-btn ui-btn--secondary font-medium ${button}`} disabled={busy} onClick={() => { setStep('choose'); }}>Back</button>
            </div>
          </div>
        ) : (
          <>
            <div className="ui-dialog-head px-5 pt-5 sm:px-6">
              <h2 id={titleId} className={`ui-dialog-title ${phone ? 'text-[19px]' : 'text-[17px]'}`}>Move to a folder</h2>
              <p id={noteId} className={`ui-dialog-note mt-1 text-ink-muted ${phone ? 'text-[14px]' : 'text-[12.5px]'}`}>“{design.name}”. It stays in Recent and All designs, whatever its folder.</p>
            </div>
            <div className="ui-dialog-body min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
              {data === null ? <p className="ui-empty" role="status">Reading your folders…</p> : null}
              {data !== null && showPersonal ? (
                design.saved ? (
                  <Choices space="personal" title="My folders" folders={data.personal.folders} value={personal} onChange={setPersonal} touch={phone} />
                ) : (
                  <p className="text-[13px] text-ink-muted">Back this design up to your account first. Folders are kept in your account, so they look the same on every device.</p>
                )
              ) : null}
              {data !== null && showTeam && team !== null ? (
                teamAllowed && design.saved ? (
                  <Choices
                    space="team"
                    title="Team folders"
                    note={`${team.name} · ${peopleWords(team.people)}`}
                    folders={team.folders}
                    value={teamChoice}
                    onChange={setTeamChoice}
                    touch={phone}
                    empty={team.canManage ? 'Your team has no folders yet. Make one beside the designs.' : 'Your team has no folders yet. The team owner and admins make them.'}
                  />
                ) : (
                  <section>
                    <h3 className="ui-overline">Team folders</h3>
                    <p className="mt-1 text-[13px] text-ink-muted" data-team-move-note>
                      {!team.active ? 'Your team’s licence has ended, so its folders cannot be changed.'
                        : !design.saved ? 'Back this design up to your account first.'
                          : 'You can see the team’s folders, but only people who can change this design can move it.'}
                    </p>
                  </section>
                )
              ) : null}
              {problem !== null ? <p role="alert" className="text-[13px] text-danger">{problem}</p> : null}
            </div>
            <div className={`ui-dialog-foot flex gap-2 px-5 pb-5 sm:px-6 ${phone ? 'flex-col' : 'flex-row-reverse flex-wrap'}`}>
              <button type="button" className={`ui-btn ui-btn--primary ${button}`} disabled={busy || data === null} onClick={next}>
                {busy ? 'Moving…' : 'Move'}
              </button>
              <button type="button" className={`ui-btn ui-btn--secondary font-medium ${button}`} onClick={onClose}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** One kind of folder as a set of choices: No folder, then the folders by name. The real radio lies over each row. */
function Choices({ space, title, note, folders, value, onChange, touch, empty }: {
  readonly space: FolderSpace;
  readonly title: string;
  readonly note?: string;
  readonly folders: readonly Folder[];
  readonly value: string | null;
  readonly onChange: (id: string | null) => void;
  readonly touch: boolean;
  readonly empty?: string;
}): React.JSX.Element {
  const groupId = useId();
  const noteId = useId();
  const rows: readonly { readonly id: string | null; readonly name: string }[] = [{ id: null, name: 'No folder' }, ...sortFolders(folders)];
  return (
    <fieldset {...(note !== undefined ? { 'aria-describedby': noteId } : {})} data-choices={space}>
      <legend className="ui-overline">{title}</legend>
      {note !== undefined ? <p id={noteId} className="text-[12px] text-ink-faint">{note}</p> : null}
      <div className="mt-1.5 flex flex-col gap-1">
        {rows.map((row) => {
          const on = row.id === value;
          return (
            <label
              key={row.id ?? 'none'}
              className={`ui-row relative flex cursor-pointer items-center gap-2.5 px-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus ${touch ? 'min-h-11 text-[15px]' : 'min-h-9 text-[13px]'} ${on ? 'row-on font-semibold' : ''}`}
            >
              <input
                type="radio"
                name={`${space}-${groupId}`}
                className="absolute inset-0 cursor-pointer opacity-0"
                checked={on}
                onChange={() => { onChange(row.id); }}
              />
              <span aria-hidden className={`grid size-4 shrink-0 place-items-center rounded-full border ${on ? 'border-ink' : 'border-edge-field'}`}>
                {on ? <span className="size-2 rounded-full bg-ink" /> : null}
              </span>
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
            </label>
          );
        })}
        {folders.length === 0 && empty !== undefined ? <p className="text-[12.5px] text-ink-faint">{empty}</p> : null}
      </div>
    </fieldset>
  );
}
