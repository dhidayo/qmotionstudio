import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { onTrial, refreshAccount, useAccount, type Account } from '@/account/account';
import { requestSignIn } from '@/account/signIn';
import { effectivePlan } from '@/entitlements/plan';
import {
  acceptInvite, changeMemberRole, claimTeamDomain, fetchTeam, inviteToTeam, leaveTeam, previewInvite, removeFromTeam, removeTeamDomain,
  setTeamDomainLock, verifyTeamDomain, withdrawInvite,
  type DomainSetup, type InvitePreview, type Membership, type Result, type ReturnPlan, type Team, type TeamAnswer, type TeamContext,
} from '@/orders/api';
import { lockedMessage } from '@/orders/teamDomain';
import {
  DEFAULT_MEMBER_ROLE, ROLE_DESCRIPTIONS, ROLE_LABELS, assignableRoles, can, canManage,
  type MemberRole, type TeamRole,
} from '@/orders/teamRoles';
import { Footer } from '../Landing';
import '../landing.css';
import './pricing.css';
import './order.css';
import { BRAND } from '@/brand';
import { teamApi } from '@/cloud/teamApi';
import { designLink, type TeamDesignSummary } from '@/cloud/teamDesigns';
import { SiteHeader } from './SiteHeader';

/**
 * `/team` (D-190, D-201): a team's seats, people and roles.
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

/** A name worth showing beside the address: not empty, and not the address again. */
function named(name: string, email: string): boolean {
  return name.trim() !== '' && name.trim().toLowerCase() !== email.toLowerCase();
}

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const article = (word: string): string => (/^[AEIOU]/i.test(word) ? 'an' : 'a');

/** "your own Pro plan, until 3 January 2027", or "the Free plan". */
function returnWords(back: ReturnPlan): string {
  if (back.plan === 'free') return 'the Free plan';
  return `your own ${back.plan === 'pro' ? 'Pro' : 'Team'} plan${back.endsAt === null ? '' : `, until ${day.format(back.endsAt)}`}`;
}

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
  if (data.team !== null && can(context.role, 'invite')) {
    return (
      <Manager
        data={data}
        team={data.team}
        context={context}
        onChange={setData}
        {...(data.membership !== null ? { membership: data.membership, onLeft } : {})}
      />
    );
  }
  if (data.membership !== null) return <MemberView membership={data.membership} onLeft={onLeft} />;
  return <p className="of-errors" role="alert">Your team could not be shown. Reload the page to try again.</p>;
}

function ownerLabel(m: Pick<Membership, 'ownerName' | 'ownerEmail'>): string {
  return named(m.ownerName, m.ownerEmail) ? m.ownerName : m.ownerEmail;
}

/** The licence line for someone on the team, active or ended. */
function LicenceLine({ active, endsAt, owner }: { readonly active: boolean; readonly endsAt: number | null; readonly owner: boolean }): React.JSX.Element {
  if (active) {
    return <>Everyone on the team has a full Pro licence{endsAt !== null && <>, until {day.format(endsAt)}</>}: no watermark, Pro designs, longer videos and pictures up to 4K.</>;
  }
  const when = endsAt === null ? '' : ` on ${day.format(endsAt)}`;
  return owner
    ? <span data-team-ended>Your team’s licence ended{when}. Everyone on it is on Free until you renew it, and Pro designs cannot be exported. <a href="/pricing">Renew your team</a>.</span>
    : <span data-team-ended>The team’s licence ended{when}, so Pro designs cannot be exported. Ask your team owner to renew it.</span>;
}

function MemberView({ membership: m, onLeft }: { readonly membership: Membership; readonly onLeft: (returnsTo: ReturnPlan, owner: string) => void }): React.JSX.Element {
  return (
    <div data-team-member-view>
      <h1 id="team-title" className="lp-display lp-display--sm">You are on a team</h1>
      <p className="lp-lede" data-team-membership>
        You are on {ownerLabel(m)}’s team ({m.ownerEmail}) since {day.format(m.joinedAt)}, as {article(ROLE_LABELS[m.role])} <strong data-my-role={m.role}>{ROLE_LABELS[m.role].toLowerCase()}</strong>.
        {' '}<LicenceLine active={m.active} endsAt={m.endsAt} owner={false} /> The team owner pays.
      </p>
      <div className="of-confirm">
        <div className="of-card">
          <h2 className="of-legend">Your role</h2>
          <p className="of-reference of-role-name">{ROLE_LABELS[m.role]}</p>
          <p className="of-hint">{ROLE_DESCRIPTIONS[m.role]} Only the team’s owner and admins can change roles.</p>
          <div className="lp-actions mt-4"><a href="/studio" className="ui-btn ui-btn--primary">Open the studio</a></div>
        </div>
        <LeaveCard membership={m} onLeft={onLeft} />
      </div>
      <div className="of-stack"><TeamDesigns /></div>
    </div>
  );
}

/**
 * The designs shared with the team (D-202): the latest few, each opening in
 * the studio. Shared from the studio's project menu or Your projects; all of
 * them are under Team designs there.
 */
function TeamDesigns(): React.JSX.Element | null {
  const [designs, setDesigns] = useState<readonly TeamDesignSummary[] | null>(null);
  useEffect(() => {
    const life = { alive: true };
    void teamApi.designs().then((result) => { if (life.alive && result.ok) setDesigns(result.data.designs); });
    return () => { life.alive = false; };
  }, []);
  // Cloud save not switched on here, or not answered: nothing to show.
  if (designs === null) return null;
  const shown = designs.slice(0, 5);
  return (
    <section className="of-card" aria-labelledby="team-designs-title" data-team-designs-card>
      <h2 id="team-designs-title" className="of-legend">Team designs</h2>
      {shown.length === 0
        ? <p className="of-hint">No shared designs yet. In the studio, open a design and choose Share with team from the menu, or from Your projects. Everyone on the team can then open it and comment on it.</p>
        : (
          <>
            <ul className="of-designs">
              {shown.map((d) => (
                <li key={`${d.ownerId}.${d.projectId}`} data-team-design-row={d.name}>
                  <span>
                    <strong>{d.name}</strong>
                    <span className="of-hint"> shared by {d.ownerName}{d.openThreads > 0 ? `, ${String(d.openThreads)} open ${d.openThreads === 1 ? 'thread' : 'threads'}` : ''}</span>
                  </span>
                  <a className="ui-btn ui-btn--secondary ui-btn--sm" href={designLink(location.origin, d.ownerId, d.projectId)} aria-label={`Open ${d.name} in the studio`}>Open</a>
                </li>
              ))}
            </ul>
            {designs.length > shown.length && <p className="of-hint mt-3">{designs.length - shown.length} more under Team designs in the studio’s Your projects.</p>}
          </>
        )}
    </section>
  );
}

/** Leave, with a confirm that says what the person goes back to; or the lock's line in its place. */
function LeaveCard({ membership: m, onLeft }: { readonly membership: Membership; readonly onLeft: (returnsTo: ReturnPlan, owner: string) => void }): React.JSX.Element {
  const id = useId();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const confirmBox = useRef<HTMLDivElement>(null);
  const leaveButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (asking) confirmBox.current?.focus(); }, [asking]);

  return (
    <div className="of-card" id="leave" data-team-leave-card>
      <h2 className="of-legend">Your place on the team</h2>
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

type Act = (run: () => Promise<Result<TeamAnswer>>, done: string) => Promise<boolean>;

function Manager({ data, team, context, membership, onChange, onLeft }: {
  readonly data: TeamAnswer;
  readonly team: Team;
  readonly context: TeamContext;
  readonly membership?: Membership;
  readonly onChange: (data: TeamAnswer) => void;
  readonly onLeft?: (returnsTo: ReturnPlan, owner: string) => void;
}): React.JSX.Element {
  const id = useId();
  const role = context.role;
  const owner = role === 'owner';
  const roles = assignableRoles(role);
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<MemberRole>(DEFAULT_MEMBER_ROLE);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const free = Math.max(0, team.seats - team.used);
  const full = free === 0;

  const act: Act = async (run, done) => {
    setBusy(true);
    setSaid(null);
    const result = await run();
    setBusy(false);
    if (!result.ok) { setSaid(result.message); return false; }
    onChange(result.data);
    setSaid(done);
    return true;
  };

  return (
    <div data-team-owner={owner ? '' : undefined} data-team-admin={owner ? undefined : ''}>
      <h1 id="team-title" className="lp-display lp-display--sm">Your team</h1>
      <p className="lp-lede">
        {owner ? null : <>You are an <strong data-my-role="admin">admin</strong> on {named(team.ownerName, team.ownerEmail) ? team.ownerName : team.ownerEmail}’s team. </>}
        {team.active
          ? <>Everyone on your team has a full Pro licence{owner && team.endsAt !== null && <>, until <span data-team-renews>{day.format(team.endsAt)}</span></>}. {owner ? 'You pay; they pay nothing.' : 'The owner pays.'}</>
          : <LicenceLine active={false} endsAt={owner ? team.endsAt : membership?.endsAt ?? null} owner={owner} />}
      </p>

      <div className="of-confirm">
        <div className="of-card">
          <h2 className="of-legend">Seats</h2>
          <p className="of-seats" data-seats-used>{team.used} of {team.seats}</p>
          <p className="of-hint">seats used: the owner, {team.members.length} {team.members.length === 1 ? 'member' : 'members'} and {team.invites.length} {team.invites.length === 1 ? 'invitation' : 'invitations'} waiting. Every seat is a full Pro licence, whatever the role.</p>
          <meter className="sr-only" min={0} max={team.seats} value={team.used} aria-label="Seats used">{team.used} of {team.seats}</meter>
          {owner && <p className="of-hint mt-3"><a href="/pricing">Renew, or change the number of seats</a></p>}

          <form
            className="mt-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              const value = email.trim();
              if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) { setError('Enter an email address like name@example.com.'); return; }
              setError(null);
              void act(() => inviteToTeam(value, inviteRole), `Invitation sent to ${value}, as ${article(ROLE_LABELS[inviteRole])} ${ROLE_LABELS[inviteRole].toLowerCase()}. It works for 7 days.`)
                .then((ok) => { if (ok) setEmail(''); });
            }}
          >
            <div className="of-field">
              <label htmlFor={`${id}-email`}>Invite by email</label>
              <input id={`${id}-email`} className="ui-field of-input" type="email" autoComplete="off" spellCheck={false} value={email}
                disabled={full || !team.active} onChange={(e) => { setEmail(e.target.value); setError(null); }}
                aria-invalid={error !== null || undefined} aria-describedby={[`${id}-hint`, error !== null ? `${id}-error` : ''].filter(Boolean).join(' ')} data-invite-email />
              <p id={`${id}-hint`} className="of-hint">
                {full ? 'Every seat is taken. Remove someone, or withdraw an invitation, to invite another person.'
                  : `${free} ${free === 1 ? 'seat' : 'seats'} free. They can accept with an account they have, or make one with that address. The invitation works for 7 days.`}
              </p>
              {error !== null && <p id={`${id}-error`} className="of-error">{error}</p>}
            </div>
            <div className="of-field">
              <label htmlFor={`${id}-role`}>Role</label>
              <select id={`${id}-role`} className="ui-field of-input" value={inviteRole} disabled={full || !team.active}
                aria-describedby={`${id}-role-hint`} onChange={(e) => { setInviteRole(e.target.value as MemberRole); }} data-invite-role>
                {roles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </select>
              <p id={`${id}-role-hint`} className="of-hint">{ROLE_DESCRIPTIONS[inviteRole]}</p>
            </div>
            <button type="submit" className="ui-btn ui-btn--primary mt-3" disabled={busy || full || !team.active} data-send-invite>Send invitation</button>
          </form>
          <p className="of-status mt-3" role="status" data-team-status>{said}</p>
        </div>

        <div className="of-card">
          <h2 className="of-legend">People</h2>
          <ul className="of-people" data-team-members>
            <li data-team-owner-row>
              <PersonName name={team.ownerName} email={team.ownerEmail} />
              <span className="of-role-tag">Owner</span>
            </li>
            {team.members.map((m) => (
              <MemberRow key={m.userId} member={m} actor={role} busy={busy} act={act} />
            ))}
            {team.invites.map((i) => (
              <li key={i.id} data-team-invite={i.email}>
                <span>{i.email}<span className="of-hint"> invited as {ROLE_LABELS[i.role].toLowerCase()}, until {day.format(i.expiresAt)}</span></span>
                {canManage(role, i.role) && (
                  <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={busy}
                    aria-label={`Withdraw the invitation to ${i.email}`} data-withdraw-invite={i.email}
                    onClick={() => { void act(() => withdrawInvite(i.id), `The invitation to ${i.email} has been withdrawn.`); }}>Withdraw</button>
                )}
              </li>
            ))}
          </ul>
          <details className="of-roles mt-4">
            <summary>What each role can do</summary>
            <dl>
              {(['owner', 'admin', 'editor', 'viewer'] as const).map((r) => (
                <div key={r}><dt>{ROLE_LABELS[r]}</dt><dd>{ROLE_DESCRIPTIONS[r]}</dd></div>
              ))}
            </dl>
          </details>
        </div>
      </div>

      <div className="of-stack"><TeamDesigns /></div>
      {owner && data.domainSetup !== null && <DomainCard team={team} setup={data.domainSetup} onChange={onChange} />}
      {membership !== undefined && onLeft !== undefined && (
        <div className="of-stack"><LeaveCard membership={membership} onLeft={onLeft} /></div>
      )}
    </div>
  );
}

function PersonName({ name, email }: { readonly name: string; readonly email: string }): React.JSX.Element {
  return <span><strong>{named(name, email) ? name : email}</strong>{named(name, email) && <span className="of-hint"> {email}</span>}</span>;
}

function MemberRow({ member: m, actor, busy, act }: { readonly member: Team['members'][number]; readonly actor: TeamRole; readonly busy: boolean; readonly act: Act }): React.JSX.Element {
  const id = useId();
  const manage = canManage(actor, m.role);
  const roles = assignableRoles(actor);
  const choices = roles.includes(m.role) ? roles : [m.role, ...roles];
  return (
    <li data-team-member={m.email}>
      <span>
        <PersonName name={m.name} email={m.email} />
        {m.locked && <span className="of-hint" data-member-locked> · kept on by your company domain</span>}
      </span>
      <span className="of-person-actions">
        {manage ? (
          <>
            <label htmlFor={`${id}-role`} className="sr-only">Role for {m.email}</label>
            <select id={`${id}-role`} className="ui-field of-input of-role-select" value={m.role} disabled={busy} data-member-role={m.email}
              onChange={(e) => {
                const to = e.target.value as MemberRole;
                void act(() => changeMemberRole(m.userId, to), `${m.email} is ${article(ROLE_LABELS[to])} ${ROLE_LABELS[to].toLowerCase()} now.`);
              }}>
              {choices.map((r) => <option key={r} value={r} disabled={!roles.includes(r)}>{ROLE_LABELS[r]}</option>)}
            </select>
            <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={busy}
              aria-label={`Remove ${m.email} from the team`} data-remove-member={m.email}
              onClick={() => {
                if (!window.confirm(`Remove ${m.email} from your team? They go back to their own plan if it is still in date, or to Free.`)) return;
                void act(() => removeFromTeam(m.userId), `${m.email} has been removed. Their seat is free.`);
              }}>Remove</button>
          </>
        ) : (
          <span className="of-role-tag" data-member-role-text={m.email}>{ROLE_LABELS[m.role]}</span>
        )}
      </span>
    </li>
  );
}

/** Copies `text`, and says so for a screen reader too. */
function CopyButton({ text, what }: { readonly text: string; readonly what: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="ui-btn ui-btn--secondary ui-btn--sm"
      aria-label={copied ? `${what} copied` : `Copy the ${what}`}
      onClick={() => {
        try {
          void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => { setCopied(false); }, 2000); }, () => undefined);
        } catch {
          // No clipboard here (an insecure page): the text is on the page to select.
        }
      }}
    >{copied ? 'Copied' : 'Copy'}</button>
  );
}

function DomainCard({ team, setup, onChange }: { readonly team: Team; readonly setup: DomainSetup; readonly onChange: (data: TeamAnswer) => void }): React.JSX.Element {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ readonly text: string; readonly bad: boolean } | null>(null);
  const domain = team.domain;

  const act = async (run: () => Promise<Result<TeamAnswer>>, done: string): Promise<void> => {
    setBusy(true);
    setSaid(null);
    const result = await run();
    setBusy(false);
    if (!result.ok) { setSaid({ text: result.message, bad: true }); return; }
    onChange(result.data);
    setSaid({ text: done, bad: false });
  };

  const locked = team.members.filter((m) => m.locked).length;

  return (
    <div className="of-stack">
      <section className="of-card of-domain" aria-labelledby={`${id}-title`} data-team-domain>
        <h2 id={`${id}-title`} className="of-legend">Company domain</h2>
        {setup.ownDomain === null || setup.publicProvider ? (
          <p className="of-hint" data-domain-unavailable>
            {setup.ownDomain === null
              ? 'Your sign-in address has no domain we can read.'
              : `You sign in with a ${setup.ownDomain} address, which is a public email provider, so there is no company domain to claim. To use this, the team owner needs to sign in with a work address, such as name@yourcompany.com.`}
          </p>
        ) : domain === null ? (
          <>
            <p className="of-hint">
              You sign in with an address at <strong>{setup.ownDomain}</strong>. Claim it as your company domain, prove it is yours with a DNS record,
              and you can then keep people with {setup.ownDomain} addresses on this team, so they cannot leave it themselves.
            </p>
            <button type="button" className="ui-btn ui-btn--primary mt-3" disabled={busy} data-claim-domain
              onClick={() => { void act(claimTeamDomain, `${setup.ownDomain ?? ''} is claimed. Add the DNS record below, then verify it.`); }}>Claim {setup.ownDomain}</button>
          </>
        ) : domain.verifiedAt === null ? (
          <>
            <p className="of-hint">
              To prove <strong>{domain.domain}</strong> is yours, add this TXT record where your domain’s DNS is managed (your domain registrar or host), then press Verify.
              DNS changes can take up to an hour to appear.
            </p>
            {setup.record !== null && (
              <dl className="of-record" data-domain-record>
                <div><dt>Type</dt><dd><code>TXT</code></dd></div>
                <div><dt>Name</dt><dd><code data-record-name>{setup.record.name}</code><CopyButton text={setup.record.name} what="record name" /></dd></div>
                <div><dt>Value</dt><dd><code data-record-value>{setup.record.value}</code><CopyButton text={setup.record.value} what="record value" /></dd></div>
              </dl>
            )}
            <div className="of-ask-actions mt-3">
              <button type="button" className="ui-btn ui-btn--primary" disabled={busy} data-verify-domain
                onClick={() => { void act(verifyTeamDomain, `${domain.domain} is verified.`); }}>Verify</button>
              <button type="button" className="ui-btn ui-btn--secondary" disabled={busy} data-remove-domain
                onClick={() => { void act(removeTeamDomain, 'The domain claim has been removed.'); }}>Remove the claim</button>
            </div>
          </>
        ) : (
          <>
            <p className="of-hint" data-domain-verified>
              <strong>{domain.domain}</strong> is verified as your company domain, since {day.format(domain.verifiedAt)}.
            </p>
            <div className="of-switch-row mt-3">
              <input
                id={`${id}-lock`}
                type="checkbox"
                role="switch"
                className="of-switch"
                checked={domain.lockMembers}
                disabled={busy}
                aria-describedby={`${id}-lock-hint`}
                data-domain-lock
                onChange={(e) => {
                  const lock = e.target.checked;
                  void act(() => setTeamDomainLock(lock), lock ? `People with @${domain.domain} addresses are kept on the team.` : `People with @${domain.domain} addresses can leave the team again.`);
                }}
              />
              <label htmlFor={`${id}-lock`}>Keep members with @{domain.domain} addresses on this team</label>
            </div>
            <p id={`${id}-lock-hint`} className="of-hint mt-3">
              While this is on, they cannot leave the team themselves; you and your admins can still remove them. Members on other domains can always leave.
              Turning this off, or the team plan ending, frees them.
              {domain.lockMembers && ` ${locked} ${locked === 1 ? 'member is' : 'members are'} kept on now.`}
            </p>
            <button type="button" className="ui-btn ui-btn--secondary mt-3" disabled={busy} data-remove-domain
              onClick={() => {
                if (!window.confirm(`Remove ${domain.domain} as your company domain? Members on it will be able to leave, and you would need to verify it again to keep them on.`)) return;
                void act(removeTeamDomain, 'The company domain has been removed.');
              }}>Remove the domain</button>
          </>
        )}
        <p className={`of-status mt-3${said?.bad === true ? ' of-error' : ''}`} role="status" data-domain-status>{said?.text ?? ''}</p>
      </section>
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
    return (
      <>
        <h1 id="team-title" className="lp-display lp-display--sm">You have joined the team</h1>
        <p className="lp-lede" data-invite-accepted>You are on {state.owner}’s team now, as {article(ROLE_LABELS[state.role])} {ROLE_LABELS[state.role].toLowerCase()}, with a full Pro licence.</p>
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
