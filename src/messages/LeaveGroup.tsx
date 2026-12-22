import { useRef, useState } from 'react';
import { ConfirmDialog } from '@/ui/shell/ConfirmDialog';
import { messagesApi } from './api';
import { leaveWords } from './groups';

/**
 * Leave group (D-227): a button in a group's conversation and in its Edit
 * group window, and the confirm it opens, which says what leaving does. The
 * confirm is the shared `ConfirmDialog` (D-168): focus starts on "Stay in the
 * group", Tab stays inside, Escape or a press outside stays, and focus goes
 * back to Leave group. Only the caller leaves: there is nobody else's id to
 * send.
 */
export function LeaveGroup({ groupId, title, others, small = true, onLeft }: {
  readonly groupId: string;
  readonly title: string;
  /** How many other people are in the group now. */
  readonly others: number;
  readonly small?: boolean;
  /** The caller is out of the group. */
  readonly onLeft: () => void;
}): React.JSX.Element {
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const words = leaveWords(title, others);

  const stay = (): void => { setProblem(null); setConfirming(false); };
  const leave = async (): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    setProblem(null);
    const result = await messagesApi.leave(groupId);
    busy.current = false;
    if (!result.ok) { setProblem(result.message); return; }
    setConfirming(false);
    onLeft();
  };

  return (
    <>
      <button
        type="button"
        className={`ui-btn ui-btn--quiet${small ? ' ui-btn--sm' : ''} ib-btn ib-leave`}
        onClick={() => { setConfirming(true); }}
        aria-label={`Leave group ${title}`}
        aria-haspopup="dialog"
        data-leave-group
      >
        Leave group
      </button>
      {confirming && (
        <ConfirmDialog
          title={words.question}
          testId="leave-group"
          onCancel={stay}
          choices={[
            { label: 'Stay in the group', onSelect: stay },
            { label: 'Leave group', onSelect: () => { void leave(); }, danger: true },
          ]}
        >
          {words.detail.map((line) => <p key={line}>{line}</p>)}
          {problem !== null && <p role="alert" className="ib-problem" data-leave-group-problem>{problem}</p>}
        </ConfirmDialog>
      )}
    </>
  );
}
