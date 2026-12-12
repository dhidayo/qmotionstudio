import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NameForm } from '@/account/NameStep';
import { onTrial, refreshAccount, useAccount, type Account } from '@/account/account';
import { requestSignIn } from '@/account/signIn';
import { effectivePlan } from '@/entitlements/plan';
import { acceptInvite, fetchTeam, previewInvite, type InvitePreview, type ReturnPlan, type TeamAnswer } from '@/orders/api';
import { ROLE_DESCRIPTIONS, ROLE_LABELS, can, type MemberRole } from '@/orders/teamRoles';
import { Footer } from '../Landing';
import '../landing.css';
import './pricing.css';
import './order.css';
import { BRAND } from '@/brand';
import { SiteHeader } from './SiteHeader';
import { TeamConsole } from './team/TeamConsole';
import { article, day, returnWords } from './team/shared';
import './team/team.css';

/**
 * `/team` (D-190, D-201): a team's seats, people and roles; since D-204 a
 * console with its own navigation (./team/TeamConsole.tsx), one section an
 * address under `/team/`.
 *
 * - The owner of a paid Team plan, and the team's admins, see seats used out
 *   of seats available, invite people by email with a role, withdraw
 *   invitations, remove members and change their roles, each within what
 *   their role allows (src/orders/teamRoles.ts; the server checks again).
 *   Only the owner sees the renewal date and the company domain.
 * - An editor or viewer sees their team, their role and the owner, and can
 *   leave, unless the company domain lock keeps them on.
 * - `/team?invite=…` is an invitation: sign in (or create an account) with
 *   the address it was sent to, and accept.
 */

export function TeamPage(): React.JSX.Element {
  const token = useMemo(() => new URLSearchParams(location.search).get('invite'), []);
  useEffect(() => { document.title = `Your team · ${BRAND.name}`; }, []);
  return (
    <div className="lp pr" data-team-page>
      <a href="#main" className="lp-skip">Skip to content</a>
      <SiteHeader page="team" />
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

function SignInFirst({ why, returnTo, label = 'Sign in', title, note }: {
  readonly why: string; readonly returnTo: string; readonly label?: string; readonly title?: string; readonly note?: string;
}): React.JSX.Element {
  return (
    <>
      <p className="lp-lede">{why}</p>
      <button
        type="button"
        className="ui-btn ui-btn--primary lp-cta"
        data-team-sign-in
        onClick={() => { void requestSignIn({ returnTo, ...(title === undefined ? {} : { title }), ...(note === undefined ? {} : { note }) }); }}
      >{label}</button>
    </>
  );
}

type Left = { readonly returnsTo: ReturnPlan; readonly owner: string };

function TeamView(): React.JSX.Element {
  const account = useAccount();
  const [data, setData] = useState<TeamAnswer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [left, setLeft] = useState<Left | null>(null);

  const load = useCallback(async () => {
    const result = await fetchTeam();
    if (result.ok) { setData(result.data); setProblem(null); } else setProblem(result.message);
  }, []);
  useEffect(() => { if (account.status === 'signed-in') void load(); }, [account.status, load]);

  if (account.status === 'signed-out') {
    return <><h1 id="team-title" className="lp-display lp-display--sm">Your team</h1><SignInFirst why="Sign in to see your team." returnTo="/team" /></>;
  }
  if (left !== null) return <LeftTeam left={left} />;
  if (data === null) {
    return (
      <>
        <h1 id="team-title" className="lp-display lp-display--sm">Your team</h1>
        {problem !== null ? <p className="of-errors" role="alert">{problem}</p> : <p className="of-note" role="status">Loading…</p>}
      </>
    );
  }
  const context = data.context;
  if (context === null) {
    return (
      <>
        <h1 id="team-title" className="lp-display lp-display--sm">You do not have a team yet</h1>
        <p className="lp-lede">A Team plan gives Pro to everyone you invite, on one bill. Choose a team size to order one.</p>
        <div className="lp-actions"><a href="/pricing" className="ui-btn ui-btn--primary lp-cta">See Team plans</a></div>
      </>
    );
  }
  const onLeft = (returnsTo: ReturnPlan, owner: string): void => {
    setLeft({ returnsTo, owner });
    // The plan on the account changed: the studio reads it from the session.
    void refreshAccount();
  };
  const manages = data.team !== null && can(context.role, 'invite');
  if (manages || data.membership !== null) {
    return <TeamConsole data={data} team={data.team} context={context} membership={data.membership} onChange={setData} onLeft={onLeft} />;
  }
  return <p className="of-errors" role="alert">Your team could not be shown. Reload the page to try again.</p>;
}

function LeftTeam({ left }: { readonly left: Left }): React.JSX.Element {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <div data-team-left>
      <h1 id="team-title" ref={heading} tabIndex={-1} className="lp-display lp-display--sm">You have left the team</h1>
      <p className="lp-lede" role="status">
        You are no longer on {left.owner}’s team. Your account is on {returnWords(left.returnsTo)} now.
        {left.returnsTo.plan === 'free' ? ' You can buy Pro of your own, or stay on Free.' : ''}
      </p>
      <div className="lp-actions">
        {left.returnsTo.plan === 'free' && <a href="/pricing" className="ui-btn ui-btn--primary lp-cta">See Pro plans</a>}
        <a href="/studio" className={`ui-btn ${left.returnsTo.plan === 'free' ? 'ui-btn--secondary' : 'ui-btn--primary'} lp-cta`}>Open the studio</a>
      </div>
    </div>
  );
}

/** What joining does to the joiner's own plan, said before they accept (D-201). */
function JoinWarning({ account }: { readonly account: Account }): React.JSX.Element | null {
  const now = Date.now();
  const own = effectivePlan(account.plan, account.planEndsAt, now);
  if (own === 'pro') {
    const until = account.planEndsAt === null ? null : day.format(new Date(account.planEndsAt));
    return (
      <div className="of-warning" role="note" data-join-warning="pro">
        <p className="of-ask-title">The team licence replaces your own Pro while you are on the team</p>
        <p className="of-hint">
          You pay for Pro of your own{until === null ? '' : `, until ${until}`}. While you are on this team you use the team’s licence instead.
          Your own Pro is kept: {until === null ? 'if you leave the team, it comes back.' : `if you leave the team before ${until}, it comes back until then.`} Nothing is refunded or charged.
        </p>
      </div>
    );
  }
  if (own === 'free' && onTrial(now)) {
    return (
      <div className="of-warning" role="note" data-join-warning="trial">
        <p className="of-ask-title">Your Pro trial ends when you join</p>
        <p className="of-hint">The team’s licence takes its place. If you leave the team later, the trial does not come back.</p>
      </div>
    );
  }
  return null;
}

function Invitation({ token }: { readonly token: string }): React.JSX.Element {
  const account = useAccount();
  const [invite, setInvite] = useState<InvitePreview | null>(null);
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; owner: string; role: MemberRole } | { kind: 'refused'; message: string }>({ kind: 'idle' });
  /** The name step after joining (D-205) has been answered or skipped. */
  const [nameAsked, setNameAsked] = useState(false);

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
  const roleWords = `${article(ROLE_LABELS[invite.role])} ${ROLE_LABELS[invite.role].toLowerCase()}`;
  if (state.kind === 'done') {
    const unnamed = account.status === 'signed-in' && account.account.name.trim() === '' && !nameAsked;
    return (
      <>
        <h1 id="team-title" className="lp-display lp-display--sm">You have joined the team</h1>
        <p className="lp-lede" data-invite-accepted>You are on {state.owner}’s team now, as {article(ROLE_LABELS[state.role])} {ROLE_LABELS[state.role].toLowerCase()}, with a full Pro licence.</p>
        {unnamed && (
          // A new account has no name yet (D-205): the team sees it beside comments and on People. Skippable.
          <section className="of-card mb-6 max-w-[440px]" aria-labelledby="team-name-step" data-team-name-step>
            <h2 id="team-name-step" className="of-legend">What should we call you?</h2>
            <NameForm onDone={() => { setNameAsked(true); }} />
          </section>
        )}
        <div className="lp-actions">
          <a href="/studio" className="ui-btn ui-btn--primary lp-cta">Open the studio</a>
          <a href="/team" className="ui-btn ui-btn--secondary lp-cta">See your team</a>
        </div>
      </>
    );
  }
  const signedInAs = account.status === 'signed-in' ? account.account : null;
  return (
    <>
      <h1 id="team-title" className="lp-display lp-display--sm">Join {owner}’s team</h1>
      <p className="lp-lede">
        {owner} ({invite.ownerEmail}) has invited <strong>{invite.email}</strong> to their team, as {roleWords}. Joining gives you a full Pro licence; the owner pays.
        {' '}{ROLE_DESCRIPTIONS[invite.role]} The invitation works until {day.format(invite.expiresAt)}.
      </p>
      {signedInAs === null
        ? (
          <SignInFirst
            why={`Sign in with ${invite.email} to accept. If you do not have an account with that address yet, you can create one now.`}
            label="Sign in or create an account"
            title="Sign in or create an account"
            note={`Use ${invite.email}, the address the invitation was sent to. If it has no account yet, one is made for it.`}
            returnTo={`/team?invite=${encodeURIComponent(token)}`}
          />
        )
        : (
          <>
            {signedInAs.email.toLowerCase() !== invite.email && (
              <p className="of-errors" role="alert">You are signed in as {signedInAs.email}. Sign out and sign in with {invite.email} to accept.</p>
            )}
            <JoinWarning account={signedInAs} />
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
                  setState({ kind: 'done', owner, role: invite.role });
                });
              }}
            >Accept and join</button>
            {state.kind === 'refused' && <p className="of-errors mt-3" role="alert">{state.message}</p>}
          </>
        )}
    </>
  );
}
