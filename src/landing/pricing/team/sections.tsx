import { useEffect, useId, useState } from 'react';
import {
  changeMemberRole, inviteToTeam, removeFromTeam, withdrawInvite,
  type Membership, type RosterPerson, type Team, type TeamContext,
} from '@/orders/api';
import {
  DEFAULT_MEMBER_ROLE, ROLE_DESCRIPTIONS, ROLE_LABELS, assignableRoles, canManage,
  type MemberRole, type TeamRole,
} from '@/orders/teamRoles';
import { teamApi } from '@/cloud/teamApi';
import { designLink, type TeamDesignSummary } from '@/cloud/teamDesigns';
import { LicenceLine, PersonName, article, day, named, ownerLabel, type Act } from './shared';

/**
 * The team console's sections (D-204), split from the team page (D-190,
 * D-201, D-202) with every behaviour kept: the same calls, the same checks
 * (the server checks every change again), the same words.
 */

/* ── Overview ─────────────────────────────────────────────────────────── */

/** For the owner and the team's admins: the plan, its end date and the seats used. */
export function ManagerOverview({ team, context, membership }: { readonly team: Team; readonly context: TeamContext; readonly membership: Membership | null }): React.JSX.Element {
  const owner = context.role === 'owner';
  const free = Math.max(0, team.seats - team.used);
  return (
    <>
      <p className="lp-lede tc-lede">
        {owner ? null : <>You are an <strong data-my-role="admin">admin</strong> on {named(team.ownerName, team.ownerEmail) ? team.ownerName : team.ownerEmail}’s team. </>}
        {team.active
          ? <>Everyone on your team has a full Pro licence{owner && team.endsAt !== null && <>, until <span data-team-renews>{day.format(team.endsAt)}</span></>}. {owner ? 'You pay; they pay nothing.' : 'The owner pays.'}</>
          : <LicenceLine active={false} endsAt={owner ? team.endsAt : membership?.endsAt ?? null} owner={owner} />}
      </p>
      <div className="of-confirm tc-cards">
        <div className="of-card">
          <h3 className="of-legend">Seats</h3>
          <p className="of-seats" data-seats-used>{team.used} of {team.seats}</p>
          <p className="of-hint">seats used: the owner, {team.members.length} {team.members.length === 1 ? 'member' : 'members'} and {team.invites.length} {team.invites.length === 1 ? 'invitation' : 'invitations'} waiting. Every seat is a full Pro licence, whatever the role.</p>
          <meter className="sr-only" min={0} max={team.seats} value={team.used} aria-label="Seats used">{team.used} of {team.seats}</meter>
          <p className="of-hint mt-3">{free === 0 ? 'Every seat is taken.' : `${String(free)} ${free === 1 ? 'seat is' : 'seats are'} free.`} <a href="/team/invitations" data-team-go="invitations">Invite someone</a></p>
        </div>
        <div className="of-card">
          <h3 className="of-legend">Plan</h3>
          <p className="of-reference of-role-name" data-team-plan>Team of {team.seats}</p>
          <p className="of-hint">
            {team.active ? 'In force' : 'Ended'}
            {team.endsAt !== null ? `${team.active ? ', until' : ' on'} ${day.format(team.endsAt)}.` : '.'}
            {' '}{owner ? <a href="/team/plan" data-team-go="plan">Renew, or change the number of seats</a> : 'The owner renews the plan and changes the number of seats.'}
          </p>
          <p className="of-hint mt-3"><a href="/team/people" data-team-go="people">See the people on your team</a></p>
        </div>
      </div>
    </>
  );
}

/** For a member who cannot manage the team: who they are on it, and what it gives them. */
export function MemberOverview({ membership: m }: { readonly membership: Membership }): React.JSX.Element {
  return (
    <div data-team-member-view>
      <p className="lp-lede tc-lede" data-team-membership>
        You are on {ownerLabel(m)}’s team ({m.ownerEmail}) since {day.format(m.joinedAt)}, as {article(ROLE_LABELS[m.role])} <strong data-my-role={m.role}>{ROLE_LABELS[m.role].toLowerCase()}</strong>.
        {' '}<LicenceLine active={m.active} endsAt={m.endsAt} owner={false} /> The team owner pays.
      </p>
      <div className="of-confirm tc-cards">
        <div className="of-card">
          <h3 className="of-legend">Your role</h3>
          <p className="of-reference of-role-name">{ROLE_LABELS[m.role]}</p>
          <p className="of-hint">{ROLE_DESCRIPTIONS[m.role]} Only the team’s owner and admins can change roles.</p>
          <div className="lp-actions mt-4"><a href="/studio" className="ui-btn ui-btn--primary">Open the studio</a></div>
        </div>
        <div className="of-card">
          <h3 className="of-legend">Your plan</h3>
          <p className="of-reference of-role-name">Team</p>
          <p className="of-hint">{m.active ? 'In force' : 'Ended'}{m.endsAt !== null ? `${m.active ? ', until' : ' on'} ${day.format(m.endsAt)}.` : '.'} The team’s owner pays for it and renews it.</p>
        </div>
      </div>
    </div>
  );
}

/* ── People ───────────────────────────────────────────────────────────── */

export function PeopleSection({ team, role, busy, act }: { readonly team: Team; readonly role: TeamRole; readonly busy: boolean; readonly act: Act }): React.JSX.Element {
  return (
    <div className="of-card">
      <h3 className="of-legend">People on the team</h3>
      <ul className="of-people" data-team-members>
        <li data-team-owner-row>
          <PersonName id={team.ownerId} name={team.ownerName} email={team.ownerEmail} image={team.ownerImage} />
          <span className="of-role-tag">Owner</span>
        </li>
        {team.members.map((m) => (
          <MemberRow key={m.userId} member={m} actor={role} busy={busy} act={act} />
        ))}
      </ul>
      {team.invites.length > 0 && (
        <p className="of-hint mt-3">{team.invites.length} {team.invites.length === 1 ? 'invitation is' : 'invitations are'} waiting. <a href="/team/invitations" data-team-go="invitations">See invitations</a></p>
      )}
      <details className="of-roles mt-4">
        <summary>What each role can do</summary>
        <dl>
          {(['owner', 'admin', 'editor', 'viewer'] as const).map((r) => (
            <div key={r}><dt>{ROLE_LABELS[r]}</dt><dd>{ROLE_DESCRIPTIONS[r]}</dd></div>
          ))}
        </dl>
      </details>
    </div>
  );
}

/**
 * People for a member who cannot manage the team (D-205): who they work
 * with, read only. Everyone's picture or initials, name, address and role,
 * the owner first and marked; "You" beside their own row. The owner and
 * admins keep their own People, where roles are changed.
 */
export function MemberPeople({ people, me }: { readonly people: readonly RosterPerson[] | null | undefined; readonly me: string | null }): React.JSX.Element {
  if (people === null || people === undefined) {
    return <p className="of-note" data-team-people-unavailable>The team’s people cannot be shown right now. Reload to try again.</p>;
  }
  return (
    <div className="of-card">
      <h3 className="of-legend">People on the team</h3>
      <p className="of-hint">{people.length} {people.length === 1 ? 'person' : 'people'}. Only the team’s owner and admins can invite people or change roles.</p>
      <ul className="of-people mt-3" data-team-people>
        {people.map((p) => (
          <li key={p.id} data-team-person={p.email} data-team-owner-row={p.role === 'owner' ? '' : undefined}>
            <span>
              <PersonName id={p.id} name={p.name} email={p.email} image={p.image} />
              {p.id === me && <span className="of-hint"> · You</span>}
            </span>
            <span className="of-person-actions">
              <span className="of-role-tag" data-person-role={p.role}>{ROLE_LABELS[p.role]}</span>
            </span>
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
  );
}

function MemberRow({ member: m, actor, busy, act }: { readonly member: Team['members'][number]; readonly actor: TeamRole; readonly busy: boolean; readonly act: Act }): React.JSX.Element {
  const id = useId();
  const manage = canManage(actor, m.role);
  const roles = assignableRoles(actor);
  const choices = roles.includes(m.role) ? roles : [m.role, ...roles];
  return (
    <li data-team-member={m.email}>
      <span>
        <PersonName id={m.userId} name={m.name} email={m.email} image={m.image} />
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

/* ── Invitations ──────────────────────────────────────────────────────── */

export function InvitationsSection({ team, role, busy, act }: { readonly team: Team; readonly role: TeamRole; readonly busy: boolean; readonly act: Act }): React.JSX.Element {
  const id = useId();
  const roles = assignableRoles(role);
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<MemberRole>(DEFAULT_MEMBER_ROLE);
  const [error, setError] = useState<string | null>(null);
  const free = Math.max(0, team.seats - team.used);
  const full = free === 0;
  return (
    <div className="of-confirm tc-cards">
      <div className="of-card">
        <h3 className="of-legend">Invite someone</h3>
        <form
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
      </div>
      <div className="of-card">
        <h3 className="of-legend">Waiting invitations</h3>
        {team.invites.length === 0
          ? <p className="of-hint" data-no-invites>No invitations are waiting.</p>
          : (
            <ul className="of-people" data-team-invites>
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
          )}
      </div>
    </div>
  );
}

/* ── Team designs ─────────────────────────────────────────────────────── */

/**
 * The designs shared with the team (D-202), each opening in the studio.
 * Shared from the studio's Share button or its menu; all of them are found
 * with Find a design there too (D-222).
 */
export function TeamDesigns({ canShare = true }: { readonly canShare?: boolean }): React.JSX.Element {
  const [designs, setDesigns] = useState<readonly TeamDesignSummary[] | null | 'unavailable'>(null);
  useEffect(() => {
    const life = { alive: true };
    void teamApi.designs().then((result) => { if (life.alive) setDesigns(result.ok ? result.data.designs : 'unavailable'); });
    return () => { life.alive = false; };
  }, []);
  if (designs === null) return <p className="of-note" role="status">Loading…</p>;
  if (designs === 'unavailable') {
    return <div className="of-card"><p className="of-hint" data-team-designs-unavailable>Team designs are not available here yet. Designs shared from the studio show here once saving to your account is switched on.</p></div>;
  }
  const shown = designs.slice(0, 50);
  return (
    <section className="of-card" aria-labelledby="team-designs-title" data-team-designs-card>
      <h3 id="team-designs-title" className="of-legend">Shared with the team</h3>
      {shown.length === 0
        ? (
          // A clear way on (D-205): comments live on shared designs, so the empty list says how to make one.
          <div className="tc-empty" data-team-designs-empty>
            <p className="of-reference of-role-name">No designs shared yet</p>
            <p className="of-hint">
              {canShare
                ? 'Open a design in the studio and press Share in the top bar. Everyone on the team can then open it and leave comments on it.'
                : 'When someone on the team shares a design, it shows here. You can open it and leave comments on it.'}
            </p>
            <div className="lp-actions mt-4">
              <a href="/studio" className="ui-btn ui-btn--primary" data-team-designs-open-studio>Open the studio</a>
            </div>
          </div>
        )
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
            {designs.length > shown.length && <p className="of-hint mt-3">{designs.length - shown.length} more: find them in the studio with Find a design, in its menu.</p>}
          </>
        )}
    </section>
  );
}

/* ── Plan and seats ───────────────────────────────────────────────────── */

/** Renewing and changing the number of seats go through the order form (D-190), as buying did. */
export function PlanSection({ team, owner }: { readonly team: Team; readonly owner: boolean }): React.JSX.Element {
  return (
    <div className="of-confirm tc-cards">
      <div className="of-card">
        <h3 className="of-legend">Your plan</h3>
        <p className="of-reference of-role-name" data-team-plan>Team of {team.seats}</p>
        <p className="of-hint">
          {team.active ? 'In force' : 'Ended'}
          {team.endsAt !== null ? `${team.active ? ', until' : ' on'} ${day.format(team.endsAt)}` : ''}. {team.used} of {team.seats} seats are used.
        </p>
      </div>
      <div className="of-card">
        <h3 className="of-legend">{owner ? 'Renew or change' : 'Who renews'}</h3>
        {owner ? (
          <>
            <p className="of-hint">Renew for the same number of seats, or order a different team size. Your team keeps its people, designs and company domain.</p>
            <div className="of-ask-actions mt-3">
              <a className="ui-btn ui-btn--primary" href={`/order?plan=team&seats=${String(team.seats)}`} data-team-renew>Renew the Team of {team.seats}</a>
              <a className="ui-btn ui-btn--secondary" href="/pricing" data-team-change-seats>Change the number of seats</a>
            </div>
          </>
        ) : (
          <p className="of-hint">The team’s owner renews the plan and changes the number of seats. Ask them if you need more.</p>
        )}
      </div>
    </div>
  );
}
