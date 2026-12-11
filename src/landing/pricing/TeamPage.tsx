import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { refreshAccount, useAccount } from '@/account/account';
import { requestSignIn } from '@/account/signIn';
import {
  acceptInvite, fetchTeam, inviteToTeam, previewInvite, removeFromTeam, withdrawInvite,
  type InvitePreview, type Membership, type Team,
} from '@/orders/api';
import { Footer, Header } from '../Landing';
import '../landing.css';
import './pricing.css';
import './order.css';
import { BRAND } from '@/brand';

/**
 * `/team` (D-190): team seats. Kept simple, as the owner asked: one team an
 * account, the owner pays, owner and members only.
 *
 * - The owner of a paid Team plan sees seats used out of seats available,
 *   invites people by email up to the seat count, withdraws invitations and
 *   removes members.
 * - A member sees whose team they are on.
 * - `/team?invite=…` is an invitation: sign in with the address it was sent
 *   to, and accept.
 */

/** A name worth showing beside the address: not empty, and not the address again. */
function named(name: string, email: string): boolean {
  return name.trim() !== '' && name.trim().toLowerCase() !== email.toLowerCase();
}

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export function TeamPage(): React.JSX.Element {
  const token = useMemo(() => new URLSearchParams(location.search).get('invite'), []);
  useEffect(() => { document.title = `Your team · ${BRAND.name}`; }, []);
  return (
    <div className="lp pr" data-team-page>
      <a href="#main" className="lp-skip">Skip to content</a>
      <Header page="team" />
      <main id="main" tabIndex={-1}>
        <section className="lp-wrap pr-hero of" aria-labelledby="team-title">
          <p className="lp-eyebrow">Team</p>
          {token !== null ? <Invitation token={token} /> : <TeamView />}
        </section>
      </main>
      <Footer page="team" />
    </div>
  );
}

function SignInFirst({ why, returnTo }: { readonly why: string; readonly returnTo: string }): React.JSX.Element {
  return (
    <>
      <p className="lp-lede">{why}</p>
      <button type="button" className="ui-btn ui-btn--primary lp-cta" data-team-sign-in onClick={() => { void requestSignIn({ returnTo }); }}>Sign in</button>
    </>
  );
}

function TeamView(): React.JSX.Element {
  const account = useAccount();
  const [data, setData] = useState<{ team: Team | null; membership: Membership | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await fetchTeam();
    if (result.ok) { setData(result.data); setProblem(null); } else setProblem(result.message);
  }, []);
  useEffect(() => { if (account.status === 'signed-in') void load(); }, [account.status, load]);

  if (account.status === 'signed-out') {
    return <><h1 id="team-title" className="lp-display lp-display--sm">Your team</h1><SignInFirst why="Sign in to see your team." returnTo="/team" /></>;
  }
  if (data === null) {
    return (
      <>
        <h1 id="team-title" className="lp-display lp-display--sm">Your team</h1>
        {problem !== null ? <p className="of-errors" role="alert">{problem}</p> : <p className="of-note" role="status">Loading…</p>}
      </>
    );
  }
  if (data.membership !== null) {
    const m = data.membership;
    return (
      <>
        <h1 id="team-title" className="lp-display lp-display--sm">You are on a team</h1>
        <p className="lp-lede" data-team-membership>
          You are on {m.ownerName === '' ? m.ownerEmail : `${m.ownerName}'s`} team ({m.ownerEmail}) since {day.format(m.joinedAt)}. The team owner
          pays, and you have the team plan: no watermark, longer videos and pictures up to 4K. Only the owner can change the team.
        </p>
        <div className="lp-actions"><a href="/studio" className="ui-btn ui-btn--primary lp-cta">Open the studio</a></div>
      </>
    );
  }
  if (data.team === null) {
    return (
      <>
        <h1 id="team-title" className="lp-display lp-display--sm">You do not have a team yet</h1>
        <p className="lp-lede">A Team plan gives Pro to everyone you invite, on one bill. Choose a team size to order one.</p>
        <div className="lp-actions"><a href="/pricing" className="ui-btn ui-btn--primary lp-cta">See Team plans</a></div>
      </>
    );
  }
  return <Owner team={data.team} onChange={(team) => { setData({ team, membership: null }); }} />;
}

function Owner({ team, onChange }: { readonly team: Team; readonly onChange: (team: Team) => void }): React.JSX.Element {
  const id = useId();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const free = Math.max(0, team.seats - team.used);
  const full = free === 0;

  const act = async (run: () => ReturnType<typeof removeFromTeam>, done: string): Promise<boolean> => {
    setBusy(true);
    setSaid(null);
    const result = await run();
    setBusy(false);
    if (!result.ok) { setSaid(result.message); return false; }
    onChange(result.data.team);
    setSaid(done);
    return true;
  };

  return (
    <div data-team-owner>
      <h1 id="team-title" className="lp-display lp-display--sm">Your team</h1>
      <p className="lp-lede">
        {team.active
          ? <>Everyone on your team has the Team plan{team.endsAt !== null && <>, until {day.format(team.endsAt)}</>}. You pay; they pay nothing.</>
          : <>Your Team plan is not active. Renew it to give your team the plan again.</>}
      </p>

      <div className="of-confirm">
        <div className="of-card">
          <h2 className="of-legend">Seats</h2>
          <p className="of-reference" data-seats-used>{team.used} of {team.seats}</p>
          <p className="of-hint">seats used: you, {team.members.length} {team.members.length === 1 ? 'member' : 'members'} and {team.invites.length} {team.invites.length === 1 ? 'invitation' : 'invitations'} waiting.</p>
          <meter className="sr-only" min={0} max={team.seats} value={team.used} aria-label="Seats used">{team.used} of {team.seats}</meter>

          <form
            className="mt-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              const value = email.trim();
              if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) { setError('Enter an email address like name@example.com.'); return; }
              setError(null);
              void act(() => inviteToTeam(value), `Invitation sent to ${value}. It works for 7 days.`).then((ok) => { if (ok) setEmail(''); });
            }}
          >
            <div className="of-field">
              <label htmlFor={`${id}-email`}>Invite by email</label>
              <input id={`${id}-email`} className="ui-field of-input" type="email" autoComplete="off" spellCheck={false} value={email}
                disabled={full || !team.active} onChange={(e) => { setEmail(e.target.value); setError(null); }}
                aria-invalid={error !== null || undefined} aria-describedby={[`${id}-hint`, error !== null ? `${id}-error` : ''].filter(Boolean).join(' ')} data-invite-email />
              <p id={`${id}-hint`} className="of-hint">
                {full ? 'Every seat is taken. Remove someone, or withdraw an invitation, to invite another person.' : `${free} ${free === 1 ? 'seat' : 'seats'} free. The invitation works for 7 days.`}
              </p>
              {error !== null && <p id={`${id}-error`} className="of-error">{error}</p>}
            </div>
            <button type="submit" className="ui-btn ui-btn--primary mt-3" disabled={busy || full || !team.active} data-send-invite>Send invitation</button>
          </form>
          <p className="of-status mt-3" role="status" data-team-status>{said}</p>
        </div>

        <div className="of-card">
          <h2 className="of-legend">People</h2>
          <ul className="of-people" data-team-members>
            <li><span><strong>{named(team.ownerName, team.ownerEmail) ? team.ownerName : team.ownerEmail}</strong>{named(team.ownerName, team.ownerEmail) && <span className="of-hint"> {team.ownerEmail}</span>}</span><span className="of-hint">Owner</span></li>
            {team.members.map((m) => (
              <li key={m.userId} data-team-member={m.email}>
                <span><strong>{named(m.name, m.email) ? m.name : m.email}</strong>{named(m.name, m.email) && <span className="of-hint"> {m.email}</span>}</span>
                <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={busy}
                  aria-label={`Remove ${m.email} from the team`} data-remove-member={m.email}
                  onClick={() => {
                    if (!window.confirm(`Remove ${m.email} from your team? They go back to the Free plan.`)) return;
                    void act(() => removeFromTeam(m.userId), `${m.email} has been removed. Their seat is free.`);
                  }}>Remove</button>
              </li>
            ))}
            {team.invites.map((i) => (
              <li key={i.id} data-team-invite={i.email}>
                <span>{i.email}<span className="of-hint"> invited, until {day.format(i.expiresAt)}</span></span>
                <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={busy}
                  aria-label={`Withdraw the invitation to ${i.email}`}
                  onClick={() => { void act(() => withdrawInvite(i.id), `The invitation to ${i.email} has been withdrawn.`); }}>Withdraw</button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function Invitation({ token }: { readonly token: string }): React.JSX.Element {
  const account = useAccount();
  const [invite, setInvite] = useState<InvitePreview | null>(null);
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; owner: string } | { kind: 'refused'; message: string }>({ kind: 'idle' });

  useEffect(() => {
    let alive = true;
    void previewInvite(token).then((result) => {
      if (alive) setInvite(result.ok ? result.data.invite : { state: 'unknown' });
    });
    return () => { alive = false; };
  }, [token]);

  if (invite === null) return <><h1 id="team-title" className="lp-display lp-display--sm">Team invitation</h1><p className="of-note" role="status">Loading…</p></>;
  if (invite.state !== 'open') {
    const words = invite.state === 'expired' ? 'This invitation has expired. Ask the team owner to invite you again.'
      : invite.state === 'used' ? 'This invitation has already been used or withdrawn.'
        : 'This invitation link is not one we know. Ask the team owner for a new one.';
    return <><h1 id="team-title" className="lp-display lp-display--sm">Team invitation</h1><p className="lp-lede" data-invite-state={invite.state}>{words}</p></>;
  }
  const owner = invite.ownerName === '' ? invite.ownerEmail : invite.ownerName;
  if (state.kind === 'done') {
    return (
      <>
        <h1 id="team-title" className="lp-display lp-display--sm">You have joined the team</h1>
        <p className="lp-lede" data-invite-accepted>You are on {state.owner}'s team now, with the team plan.</p>
        <div className="lp-actions"><a href="/studio" className="ui-btn ui-btn--primary lp-cta">Open the studio</a></div>
      </>
    );
  }
  return (
    <>
      <h1 id="team-title" className="lp-display lp-display--sm">Join {owner}'s team</h1>
      <p className="lp-lede">
        {owner} ({invite.ownerEmail}) has invited <strong>{invite.email}</strong> to their team. Joining gives you the team plan; the owner pays.
        The invitation works until {day.format(invite.expiresAt)}.
      </p>
      {account.status !== 'signed-in'
        ? <SignInFirst why={`Sign in with ${invite.email} to accept.`} returnTo={`/team?invite=${encodeURIComponent(token)}`} />
        : (
          <>
            {account.account.email.toLowerCase() !== invite.email && (
              <p className="of-errors" role="alert">You are signed in as {account.account.email}. Sign out and sign in with {invite.email} to accept.</p>
            )}
            <button
              type="button"
              className="ui-btn ui-btn--primary lp-cta"
              disabled={state.kind === 'busy'}
              data-accept-invite
              onClick={() => {
                setState({ kind: 'busy' });
                void acceptInvite(token).then(async (result) => {
                  if (!result.ok) { setState({ kind: 'refused', message: result.message }); return; }
                  // The plan is on the account now: the studio reads it from the session.
                  await refreshAccount();
                  setState({ kind: 'done', owner });
                });
              }}
            >Accept and join</button>
            {state.kind === 'refused' && <p className="of-errors mt-3" role="alert">{state.message}</p>}
          </>
        )}
    </>
  );
}
