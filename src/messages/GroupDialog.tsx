import { useEffect, useId, useRef, useState } from 'react';
import { Avatar } from '@/account/Avatar';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { messagesApi } from './api';
import { draftProblem, groupPatch, selfAddNote } from './groups';
import { LeaveGroup } from './LeaveGroup';
import { labelOf } from './mentionText';
import { GROUP_NAME_MAX, type GroupSummary, type MessagePerson } from './rules';

/**
 * New group, Edit group and Groups (D-211), for the team's owner and admins:
 * one modal window. Focus goes in, Tab stays in, Escape and Cancel close it,
 * and focus goes back to the button that opened it (`useDialogFocus`, D-169).
 *
 * Groups lists every group on the team with its people, the ones the caller
 * is not in included: they see its name and people, never its messages,
 * unless they add themselves, which its people are shown.
 */

export type GroupDialogMode =
  | { readonly kind: 'new' }
  | { readonly kind: 'edit'; readonly group: GroupSummary }
  | { readonly kind: 'manage' };

export function GroupDialog({ mode: first, people, meId, onClose, onChanged, onLeft }: {
  readonly mode: GroupDialogMode;
  readonly people: readonly MessagePerson[];
  readonly meId: string;
  readonly onClose: () => void;
  /** Something changed: `open` is a group to show next (one just made that the caller is in). */
  readonly onChanged: (open: string | null) => void;
  /** The caller left this group themselves (D-227). */
  readonly onLeft: (id: string, title: string) => void;
}): React.JSX.Element {
  const [mode, setMode] = useState<GroupDialogMode>(first);
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const bodyId = useId();
  useDialogFocus(box, { onEscape: onClose });
  // A new view in the window: its heading takes focus, so a screen reader hears where it is.
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) { firstView.current = false; return; }
    heading.current?.focus();
  }, [mode]);

  const title = mode.kind === 'new' ? 'New group' : mode.kind === 'edit' ? 'Edit group' : 'Groups';
  const description = mode.kind === 'manage'
    ? 'Every group on your team. You see each group’s name and people; you read its messages only if you are in it.'
    : 'A group is a conversation for the people you choose. Only they can read it.';

  return (
    <div
      className="scrim fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-4"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        data-group-dialog={mode.kind}
        className="glass ui-dialog ib-dialog max-h-[92vh] w-full max-w-[500px] overflow-y-auto rounded-t-2xl p-5 text-ink sm:rounded-2xl sm:p-6"
      >
        <h2 id={titleId} ref={heading} tabIndex={-1} className="ui-dialog-title text-[18px]">{title}</h2>
        <p id={bodyId} className="mt-1.5 text-[14px] text-ink-muted">{description}</p>
        <div className="mt-4">
          {mode.kind === 'manage'
            ? <GroupList people={people} onEdit={(group) => { setMode({ kind: 'edit', group }); }} onNew={() => { setMode({ kind: 'new' }); }} onClose={onClose} />
            : (
              <GroupForm
                key={mode.kind === 'edit' ? mode.group.id : 'new'}
                group={mode.kind === 'edit' ? mode.group : null}
                people={people}
                meId={meId}
                onCancel={first.kind === 'manage' ? () => { setMode({ kind: 'manage' }); } : onClose}
                cancelLabel={first.kind === 'manage' ? 'Back to groups' : 'Cancel'}
                onDone={(open) => { onChanged(open); onClose(); }}
                onLeft={onLeft}
              />
            )}
        </div>
      </div>
    </div>
  );
}

function GroupList({ people, onEdit, onNew, onClose }: {
  readonly people: readonly MessagePerson[];
  readonly onEdit: (group: GroupSummary) => void;
  readonly onNew: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [groups, setGroups] = useState<readonly GroupSummary[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void messagesApi.groups().then((result) => {
      if (!alive) return;
      if (result.ok) setGroups(result.data.groups); else setProblem(result.message);
    });
    return () => { alive = false; };
  }, []);
  const byId = new Map(people.map((p) => [p.id, p]));
  return (
    <>
      {groups === null && problem === null && <p className="ib-quiet" role="status">Loading groups…</p>}
      {problem !== null && <p role="alert" className="ib-problem">{problem}</p>}
      {groups !== null && groups.length === 0 && <p className="ib-quiet" data-no-groups>No groups yet.</p>}
      {groups !== null && groups.length > 0 && (
        <ul className="ib-group-admin" data-group-admin-list>
          {groups.map((g) => {
            const names = g.memberIds.map((id) => { const p = byId.get(id); return p === undefined ? 'someone' : labelOf(p); });
            return (
              <li key={g.id} className="ib-group-admin-row" data-group-admin={g.id}>
                <span className="ib-row-words">
                  <span className="ib-row-title">{g.title}</span>
                  <span className="ib-row-preview">{names.length === 0 ? 'Nobody' : names.join(', ')}</span>
                  <span className="ib-quiet">{g.member ? 'You are in this group.' : 'You are not in this group, so you cannot read its messages.'}</span>
                </span>
                <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm ib-btn" onClick={() => { onEdit(g); }} aria-label={`Edit ${g.title}`} data-edit-group>
                  Edit
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="ib-dialog-foot">
        <button type="button" className="ui-btn ui-btn--secondary ib-btn" onClick={onClose}>Close</button>
        <button type="button" className="ui-btn ui-btn--primary ib-btn" onClick={onNew} data-new-group-from-list>New group</button>
      </div>
    </>
  );
}

function GroupForm({ group, people, meId, onCancel, cancelLabel, onDone, onLeft }: {
  readonly group: GroupSummary | null;
  readonly people: readonly MessagePerson[];
  readonly meId: string;
  readonly onCancel: () => void;
  readonly cancelLabel: string;
  readonly onDone: (open: string | null) => void;
  readonly onLeft: (id: string, title: string) => void;
}): React.JSX.Element {
  const before = { name: group?.title ?? '', memberIds: group?.memberIds ?? [] };
  const [name, setName] = useState(before.name);
  // A new group starts with its maker in it: joining at creation is not "adding yourself", and they can untick themselves.
  const [chosen, setChosen] = useState<readonly string[]>(group === null ? [meId] : before.memberIds);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const nameId = useId();
  const noteId = useId();
  const nameField = useRef<HTMLInputElement>(null);
  const note = group === null ? null : selfAddNote(meId, before.memberIds, chosen);
  // Me first, then the team by name.
  const ordered = [...people].sort((a, b) => (a.id === meId ? -1 : b.id === meId ? 1 : labelOf(a).localeCompare(labelOf(b), 'en-GB')));

  const save = async (): Promise<void> => {
    const draft = { name, memberIds: chosen };
    const wrong = draftProblem(draft);
    if (wrong !== null) { setProblem(wrong); if (name.trim() === '') nameField.current?.focus(); return; }
    setBusy(true);
    setProblem(null);
    if (group === null) {
      const result = await messagesApi.createGroup(name, chosen);
      setBusy(false);
      if (!result.ok) { setProblem(result.message); return; }
      onDone(chosen.includes(meId) ? result.data.id : null);
      return;
    }
    const patch = groupPatch(before, draft);
    if (patch === null) { setBusy(false); onDone(null); return; }
    const result = await messagesApi.updateGroup(group.id, patch);
    setBusy(false);
    if (!result.ok) { setProblem(result.message); return; }
    onDone(!group.member && chosen.includes(meId) ? group.id : null);
  };

  const remove = async (): Promise<void> => {
    if (group === null) return;
    setBusy(true);
    const result = await messagesApi.deleteGroup(group.id);
    setBusy(false);
    if (!result.ok) { setProblem(result.message); setConfirming(false); return; }
    onDone(null);
  };

  return (
    <form
      className="ib-group-form"
      data-group-form
      noValidate
      onSubmit={(event) => { event.preventDefault(); void save(); }}
    >
      <label htmlFor={nameId} className="ib-field-label">Name</label>
      <input
        id={nameId}
        ref={nameField}
        className="ui-field ib-field"
        type="text"
        value={name}
        maxLength={GROUP_NAME_MAX}
        autoComplete="off"
        required
        onChange={(event) => { setName(event.target.value); }}
        data-group-name
      />
      <fieldset className="ib-fieldset" aria-describedby={note === null ? undefined : noteId}>
        <legend className="ib-field-label">People</legend>
        <ul className="ib-group-people">
          {ordered.map((p) => {
            const on = chosen.includes(p.id);
            return (
              <li key={p.id}>
                <label className="ib-check ib-person-check">
                  <input
                    type="checkbox"
                    checked={on}
                    data-group-member={p.email}
                    onChange={() => { setChosen(on ? chosen.filter((id) => id !== p.id) : [...chosen, p.id]); }}
                  />
                  <Avatar person={p} size={28} />
                  <span className="ib-row-words">
                    <span className="ib-row-title">{labelOf(p)}{p.id === meId ? ' (you)' : ''}</span>
                    {p.name !== '' && <span className="ib-row-preview">{p.email}</span>}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {note !== null && <p id={noteId} className="ib-note" data-self-add-note>{note}</p>}
      </fieldset>
      {problem !== null && <p role="alert" className="ib-problem" data-group-problem>{problem}</p>}
      {group !== null && (
        <div className="ib-danger-zone">
          {group.member && !confirming && (
            <LeaveGroup
              groupId={group.id}
              title={group.title}
              others={before.memberIds.filter((id) => id !== meId).length}
              onLeft={() => { onLeft(group.id, group.title); }}
            />
          )}
          {confirming ? (
            <div role="group" aria-label="Confirm deleting this group" className="ib-confirm-block">
              <p className="ib-quiet">Delete “{group.title}” and all its messages for everyone? This cannot be undone.</p>
              <div className="ib-dialog-foot ib-dialog-foot--start">
                <button type="button" className="ui-btn ui-btn--danger ui-btn--sm ib-btn" disabled={busy} onClick={() => { void remove(); }} data-confirm-delete-group>
                  Delete group
                </button>
                <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm ib-btn" onClick={() => { setConfirming(false); }}>Keep it</button>
              </div>
            </div>
          ) : (
            <button type="button" className="ui-btn ui-btn--quiet ui-btn--sm ib-btn" onClick={() => { setConfirming(true); }} data-delete-group>
              Delete group
            </button>
          )}
        </div>
      )}
      <div className="ib-dialog-foot">
        <button type="button" className="ui-btn ui-btn--secondary ib-btn" onClick={onCancel}>{cancelLabel}</button>
        <button type="submit" className="ui-btn ui-btn--primary ib-btn" disabled={busy} data-save-group>
          {busy ? 'Saving…' : group === null ? 'Make group' : 'Save'}
        </button>
      </div>
    </form>
  );
}
