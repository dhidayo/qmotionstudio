import { useEffect, useId, useRef, useState } from 'react';
import { leaveTeam, type Membership, type ReturnPlan } from '@/orders/api';
import { lockedMessage } from '@/orders/teamDomain';
import { ownerLabel, returnWords } from './shared';

/**
 * Leave the team (D-201): a confirm that says what the person goes back to;
 * or, while the company domain lock holds them, the lock's line in its place.
 */
export function LeaveCard({ membership: m, onLeft }: { readonly membership: Membership; readonly onLeft: (returnsTo: ReturnPlan, owner: string) => void }): React.JSX.Element {
  const id = useId();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const confirmBox = useRef<HTMLDivElement>(null);
  const leaveButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (asking) confirmBox.current?.focus(); }, [asking]);

  return (
    <div className="of-card" id="leave" data-team-leave-card>
      <h3 className="of-legend">Your place on the team</h3>
      {m.lockedBy !== null ? (
        <p className="of-hint" data-team-locked>{lockedMessage(m.lockedBy)}</p>
      ) : !asking ? (
        <>
          <p className="of-hint">You can leave the team whenever you like. You would go back to {returnWords(m.returnsTo)}.</p>
          <button ref={leaveButton} type="button" className="ui-btn ui-btn--secondary mt-3" data-leave-team onClick={() => { setAsking(true); setProblem(null); }}>Leave the team</button>
        </>
      ) : (
        <div ref={confirmBox} tabIndex={-1} role="group" aria-labelledby={`${id}-ask`} className="of-ask" data-leave-confirm>
          <p id={`${id}-ask`} className="of-ask-title">Leave {ownerLabel(m)}’s team?</p>
          <p className="of-hint">
            Straight away, your account goes back to {returnWords(m.returnsTo)}, and your seat is freed for someone else. Your projects are not touched.
            {m.returnsTo.plan === 'free' ? ' You can then buy Pro of your own, or stay on Free.' : ' You can then keep it, or buy more of it, as you like.'}
            {' '}To come back, you would need a new invitation.
          </p>
          <div className="of-ask-actions">
            <button type="button" className="ui-btn ui-btn--secondary" disabled={busy} onClick={() => { setAsking(false); requestAnimationFrame(() => { leaveButton.current?.focus(); }); }}>Stay on the team</button>
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              disabled={busy}
              data-confirm-leave
              onClick={() => {
                setBusy(true);
                void leaveTeam().then((result) => {
                  setBusy(false);
                  if (!result.ok) { setProblem(result.message); return; }
                  onLeft(result.data.returnsTo, ownerLabel(m));
                });
              }}
            >Yes, leave the team</button>
          </div>
        </div>
      )}
      {problem !== null && <p className="of-errors mt-3" role="alert">{problem}</p>}
    </div>
  );
}
