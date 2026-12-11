import { useCallback, useEffect, useId, useState } from 'react';
import type { UserRow } from '../../../server/adminData';
import type { AuditRecord } from '../../../server/audit';
import type { Membership, Team } from '../../../server/orders/team';
import { ROLE_LABELS } from '@/orders/teamRoles';
import type { TrialListing } from '../../../server/plans';
import { lapsedSchedule } from '@/plans/trial';
import { adminChange, adminGet } from '../api';
import { PLAN_NAMES, actionName, changes, count, dateInput, formatDay, formatDayTime } from '../format';
import { AdminDialog, Loading, PageTitle, Problem, Status, type Tone } from '../ui';
import { TeamFacts } from './OrdersSection';
import { PlanTag, trialWords } from './UsersSection';

type Detail = {
  readonly user: UserRow;
  readonly sessions: number;
  readonly passkeys: number;
  readonly trial: TrialListing | null;
  readonly storageUsedBytes: number | null;
  readonly history: AuditRecord[];
  readonly team: Team | null;
  readonly membership: Membership | null;
};

type Said = { readonly text: string; readonly tone: Tone } | null;
type Open = 'suspend' | 'delete' | 'sign-out' | null;

/**
 * One account (D-189): what it is on, and the admin's changes to it. Every
 * change goes to the server, which checks the admin and a recent sign-in and
 * writes the audit log; the page only shows what the server answers.
 */
export function UserDetail({ userId }: { readonly userId: string }): React.JSX.Element {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<Said>(null);
  const [open, setOpen] = useState<Open>(null);
  const [deleted, setDeleted] = useState(false);

  const load = useCallback(async () => {
    const result = await adminGet<Detail>(`/users/${encodeURIComponent(userId)}`);
    if (result.ok) { setDetail(result.data); setProblem(null); } else setProblem(result.status === 404 ? 'There is no account with that id. It may have been deleted.' : result.message);
  }, [userId]);
  useEffect(() => { void load(); }, [load]);

  const base = `/users/${encodeURIComponent(userId)}`;
  const run = async (path: string, body: unknown, what: string, done: string): Promise<boolean> => {
    setSaid(null);
    const result = await adminChange(`${base}${path}`, body, what);
    if (!result.ok) { setSaid({ text: result.message, tone: 'bad' }); return false; }
    setSaid({ text: done, tone: 'good' });
    await load();
    return true;
  };

  if (deleted) {
    return (
      <>
        <a href="#users" className="adm-back">← All users</a>
        <PageTitle>Account deleted</PageTitle>
        <Status text="The account, its sessions and its passkeys are gone. The audit log keeps that it happened, not who it was." tone="good" testId="deleted" />
      </>
    );
  }
  if (detail === null) {
    return (
      <>
        <a href="#users" className="adm-back">← All users</a>
        {problem !== null ? <><PageTitle>Account</PageTitle><Problem text={problem} /></> : <Loading />}
      </>
    );
  }

  const u = detail.user;
  return (
    <div data-user-detail={u.email}>
      <a href="#users" className="adm-back">← All users</a>
      <PageTitle lede={u.name === '' ? undefined : u.name}>{u.email}</PageTitle>
      <Status text={said?.text ?? null} tone={said?.tone} testId="user" />

      <div className="adm-grid mt-2">
        <section className="adm-panel" aria-labelledby="adm-facts">
          <h2 id="adm-facts" className="adm-h2">The account</h2>
          <dl className="adm-dl mt-3">
            <dt>Plan</dt><dd data-fact="plan"><PlanTag user={u} />{u.plan !== u.storedPlan && <> (was {PLAN_NAMES[u.storedPlan]}, ended {formatDay(u.planEndsAt)})</>}</dd>
            <dt>Plan ends</dt><dd>{u.plan === 'free' ? '—' : formatDay(u.planEndsAt, 'No end date')}</dd>
            <dt>Trial</dt><dd data-fact="trial">{trialWords(u)}</dd>
            <dt>Status</dt><dd data-fact="status">{u.banned ? <><span className="adm-tag" data-tone="bad">Suspended</span>{u.banReason !== null && <> {u.banReason}</>}</> : 'Active'}</dd>
            <dt>Role</dt><dd>{u.role === 'admin' ? 'Admin' : 'User'}</dd>
            <dt>Created</dt><dd>{formatDayTime(u.createdAt)}</dd>
            <dt>Last sign-in</dt><dd>{formatDayTime(u.lastSignInAt, 'Not recorded')}</dd>
            <dt>Signed in on</dt><dd data-fact="sessions">{detail.sessions === 1 ? '1 device' : `${count(detail.sessions)} devices`}</dd>
            <dt>Passkeys</dt><dd>{count(detail.passkeys)}</dd>
            <dt>Storage used</dt><dd data-fact="storage">Not yet. Online storage arrives in phase 2.</dd>
          </dl>
        </section>

        {(detail.team !== null || detail.membership !== null) && (
          <section className="adm-panel" aria-labelledby="adm-team">
            <h2 id="adm-team" className="adm-h2">Team</h2>
            {detail.team !== null && <TeamFacts team={detail.team} />}
            {detail.membership !== null && (
              <p className="adm-note" data-admin-membership>
                A member of the team owned by <a href={`#users/${encodeURIComponent(detail.membership.ownerId)}`}>{detail.membership.ownerEmail}</a>, since {formatDay(detail.membership.joinedAt)}, as {ROLE_LABELS[detail.membership.role].toLowerCase()}. Their plan follows the owner's.
                {detail.membership.lockedBy !== null && <> Kept on the team by the {detail.membership.lockedBy} domain lock.</>}
                {detail.membership.returnsTo.plan !== 'free' && <> Their own {detail.membership.returnsTo.plan === 'pro' ? 'Pro' : 'Team'} plan is kept{detail.membership.returnsTo.endsAt === null ? '' : `, until ${formatDay(detail.membership.returnsTo.endsAt)}`}, for when they leave.</>}
              </p>
            )}
          </section>
        )}

        <PlanForm user={u} run={run} />
        <TrialPanel trial={detail.trial} run={run} />

        <section className="adm-panel" aria-labelledby="adm-access">
          <h2 id="adm-access" className="adm-h2">Access</h2>
          <p className="adm-note">Suspending signs the account out and stops it signing in until it is reinstated. Its projects are kept.</p>
          <div className="adm-actions">
            {u.banned
              ? <button type="button" className="ui-btn ui-btn--secondary" data-action="reinstate" onClick={() => { void run('/reinstate', {}, 'reinstate this account', 'Reinstated. They can sign in again.'); }}>Reinstate</button>
              : <button type="button" className="ui-btn ui-btn--secondary" data-action="suspend" onClick={() => { setOpen('suspend'); }}>Suspend…</button>}
            <button type="button" className="ui-btn ui-btn--secondary" data-action="sign-out" disabled={detail.sessions === 0} onClick={() => { setOpen('sign-out'); }}>Sign out everywhere…</button>
          </div>
          {detail.sessions === 0 && <p className="adm-note mt-2 mb-0">Not signed in anywhere.</p>}
          <h3 className="adm-h3 adm-gap">Delete the account</h3>
          <p className="adm-note">This deletes the account, its sessions and passkeys for good. Projects on their devices stay there.</p>
          <button type="button" className="ui-btn ui-btn--danger" data-action="delete" onClick={() => { setOpen('delete'); }}>Delete account…</button>
        </section>
      </div>

      <section className="mt-2" aria-labelledby="adm-history">
        <h2 id="adm-history" className="adm-h2 mb-2">History</h2>
        {detail.history.length === 0
          ? <p className="adm-note">No admin changes yet.</p>
          : (
            <ul className="adm-history" data-user-history>
              {detail.history.map((h) => (
                <li key={h.id}>
                  <span className="text-ink-muted">{formatDayTime(h.at)}</span>{' '}
                  <strong>{actionName(h.action)}</strong>
                  {h.actorEmail !== null && <> by {h.actorEmail}</>}
                  {changes(h.before, h.after).length > 0 && (
                    <span className="text-ink-muted">: {changes(h.before, h.after).map((c) => `${c.key} ${c.before || 'none'} → ${c.after || 'none'}`).join('; ')}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        <a href={`#audit?target=${encodeURIComponent(u.id)}`} className="adm-note">See everything in the audit log</a>
      </section>

      {open === 'suspend' && (
        <SuspendDialog
          email={u.email}
          onClose={() => { setOpen(null); }}
          onSuspend={async (reason) => {
            const ok = await run('/suspend', { reason }, 'suspend this account', 'Suspended. They are signed out and cannot sign in.');
            if (ok) setOpen(null);
            return ok;
          }}
        />
      )}
      {open === 'sign-out' && (
        <AdminDialog
          title="Sign out everywhere?"
          description={<>This ends all {detail.sessions === 1 ? '1 session' : `${String(detail.sessions)} sessions`} for {u.email}. They can sign in again.</>}
          onClose={() => { setOpen(null); }}
          testId="sign-out"
        >
          <div className="adm-actions justify-end">
            <button type="button" className="ui-btn ui-btn--secondary" onClick={() => { setOpen(null); }}>Cancel</button>
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              onClick={() => {
                void run('/sign-out', {}, 'sign this account out everywhere', 'Signed out on every device.').then((ok) => { if (ok) setOpen(null); });
              }}
            >Sign out everywhere</button>
          </div>
        </AdminDialog>
      )}
      {open === 'delete' && (
        <DeleteDialog
          email={u.email}
          onClose={() => { setOpen(null); }}
          onDelete={async (typed) => {
            setSaid(null);
            const result = await adminChange(`${base}/delete`, { confirm: typed }, 'delete this account');
            if (!result.ok) return result.message;
            setOpen(null);
            setDeleted(true);
            return null;
          }}
        />
      )}
    </div>
  );
}

type Run = (path: string, body: unknown, what: string, done: string) => Promise<boolean>;

function PlanForm({ user, run }: { readonly user: UserRow; readonly run: Run }): React.JSX.Element {
  const id = useId();
  const [plan, setPlan] = useState(user.storedPlan);
  const [seats, setSeats] = useState(String(user.planSeats ?? 10));
  const [ends, setEnds] = useState(dateInput(user.planEndsAt));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  return (
    <section className="adm-panel" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="adm-h2">Plan</h2>
      <p className="adm-note">Change it by hand, for a deal or a correction. For a payment, mark its order as paid in Orders instead, so the order and the plan agree.</p>
      <form
        className="adm-form"
        data-plan-form
        onSubmit={(event) => {
          event.preventDefault();
          setProblem(null);
          const body: Record<string, unknown> = { plan };
          if (plan === 'team') {
            const n = Number(seats);
            if (!Number.isInteger(n) || n < 1) { setProblem('A team needs a whole number of people, from 1.'); return; }
            body['seats'] = n;
          }
          if (plan !== 'free') body['endsAt'] = ends === '' ? null : `${ends}T23:59:59Z`;
          setBusy(true);
          void run('/plan', body, 'change this account’s plan', `Plan changed to ${PLAN_NAMES[plan]}.`).finally(() => { setBusy(false); });
        }}
      >
        <fieldset>
          <legend className="adm-legend mb-1">Plan</legend>
          {(['free', 'pro', 'team'] as const).map((p) => (
            <label key={p} className="adm-choice">
              <input type="radio" name={`${id}-plan`} value={p} checked={plan === p} onChange={() => { setPlan(p); }} />
              {PLAN_NAMES[p]}
            </label>
          ))}
        </fieldset>
        {plan === 'team' && (
          <label className="adm-field" htmlFor={`${id}-seats`}>
            <span>People in the bundle</span>
            <input id={`${id}-seats`} className="ui-field" type="number" inputMode="numeric" min={1} step={1} value={seats} onChange={(e) => { setSeats(e.target.value); }} style={{ maxWidth: 160 }} />
          </label>
        )}
        {plan !== 'free' && (
          <label className="adm-field" htmlFor={`${id}-ends`}>
            <span>Ends on</span>
            <input id={`${id}-ends`} className="ui-field" type="date" value={ends} onChange={(e) => { setEnds(e.target.value); }} style={{ maxWidth: 200 }} aria-describedby={`${id}-ends-hint`} />
            <small id={`${id}-ends-hint`}>Leave empty for no end date. It ends at the close of that day, UTC.</small>
          </label>
        )}
        {problem !== null && <Problem text={problem} />}
        <div><button type="submit" className="ui-btn ui-btn--primary" disabled={busy}>Save plan</button></div>
      </form>
    </section>
  );
}

function TrialPanel({ trial, run }: { readonly trial: TrialListing | null; readonly run: Run }): React.JSX.Element {
  const id = useId();
  const [days, setDays] = useState('7');
  if (trial === null) {
    return (
      <section className="adm-panel" aria-labelledby={`${id}-h`}>
        <h2 id={`${id}-h`} className="adm-h2">Trial</h2>
        <p className="adm-note">This account has not started a trial. Only the account holder can start one, from the pricing page.</p>
      </section>
    );
  }
  const schedule = trial.readOnlyUntil === null ? null : lapsedSchedule(trial.endsAt);
  return (
    <section className="adm-panel" aria-labelledby={`${id}-h`} data-trial-panel>
      <h2 id={`${id}-h`} className="adm-h2">Trial</h2>
      <dl className="adm-dl mt-3 mb-4">
        <dt>Started</dt><dd>{formatDayTime(trial.startedAt)}</dd>
        <dt>{trial.state === 'active' ? 'Ends' : 'Ended'}</dt><dd data-fact="trial-ends">{formatDayTime(trial.endsAt)}</dd>
        <dt>Reminder sent</dt><dd>{formatDayTime(trial.reminderSentAt, 'Not yet')}</dd>
        {schedule !== null && <><dt>Files over 1 GB</dt><dd>Readable until {formatDay(schedule.readableUntil)}, then deleted online</dd></>}
      </dl>
      <form
        className="adm-row"
        onSubmit={(event) => {
          event.preventDefault();
          void run('/trial', { action: 'extend', days: Number(days) }, 'extend this trial', `Trial extended by ${days} ${days === '1' ? 'day' : 'days'}.`);
        }}
      >
        <label className="adm-field" htmlFor={`${id}-days`}>
          <span>Extend by (days)</span>
          <input id={`${id}-days`} className="ui-field" type="number" min={1} max={90} step={1} required value={days} onChange={(e) => { setDays(e.target.value); }} style={{ width: 110 }} />
        </label>
        <button type="submit" className="ui-btn ui-btn--secondary">Extend trial</button>
        {trial.state === 'active' && (
          <button type="button" className="ui-btn ui-btn--quiet" onClick={() => { void run('/trial', { action: 'end' }, 'end this trial', 'Trial ended now.'); }}>End trial now</button>
        )}
      </form>
    </section>
  );
}

function SuspendDialog({ email, onClose, onSuspend }: {
  readonly email: string;
  readonly onClose: () => void;
  readonly onSuspend: (reason: string) => Promise<boolean>;
}): React.JSX.Element {
  const id = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <AdminDialog
      title="Suspend this account?"
      description={<>{email} will be signed out on every device and cannot sign in until you reinstate the account. The reason is kept in the audit log.</>}
      onClose={onClose}
      testId="suspend"
    >
      <form
        className="adm-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (reason.trim() === '') { setProblem('Give a reason.'); return; }
          setBusy(true);
          void onSuspend(reason.trim()).finally(() => { setBusy(false); });
        }}
      >
        <label className="adm-field" htmlFor={`${id}-reason`}>
          <span>Reason</span>
          <textarea id={`${id}-reason`} className="ui-field" maxLength={500} required value={reason} onChange={(e) => { setReason(e.target.value); setProblem(null); }} aria-invalid={problem !== null} />
        </label>
        {problem !== null && <Problem text={problem} />}
        <div className="adm-actions justify-end">
          <button type="button" className="ui-btn ui-btn--secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="ui-btn ui-btn--danger" disabled={busy}>Suspend</button>
        </div>
      </form>
    </AdminDialog>
  );
}

function DeleteDialog({ email, onClose, onDelete }: {
  readonly email: string;
  readonly onClose: () => void;
  readonly onDelete: (typed: string) => Promise<string | null>;
}): React.JSX.Element {
  const id = useId();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const matches = typed.trim().toLowerCase() === email.toLowerCase();
  return (
    <AdminDialog
      title="Delete this account?"
      description={<>This cannot be undone. Type <strong>{email}</strong> to confirm.</>}
      onClose={onClose}
      testId="delete"
    >
      <form
        className="adm-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!matches) { setProblem('Type the email address exactly.'); return; }
          setBusy(true);
          void onDelete(typed.trim()).then((p) => { setProblem(p); }).finally(() => { setBusy(false); });
        }}
      >
        <label className="adm-field" htmlFor={`${id}-confirm`}>
          <span>Email address</span>
          <input id={`${id}-confirm`} className="ui-field" type="email" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => { setTyped(e.target.value); setProblem(null); }} aria-invalid={problem !== null} />
        </label>
        {problem !== null && <Problem text={problem} />}
        <div className="adm-actions justify-end">
          <button type="button" className="ui-btn ui-btn--secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="ui-btn ui-btn--danger" disabled={busy || !matches}>Delete for good</button>
        </div>
      </form>
    </AdminDialog>
  );
}
