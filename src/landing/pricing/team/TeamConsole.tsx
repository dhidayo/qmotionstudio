import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { can } from '@/orders/teamRoles';
import { canEditTeamDesign } from '@/cloud/teamDesigns';
import type { Membership, ReturnPlan, Team, TeamAnswer, TeamContext } from '@/orders/api';
import type { TEAM_SECTIONS } from './paths';
import { DomainCard } from './DomainSection';
import { LeaveCard } from './LeaveSection';
import { InvitationsSection, ManagerOverview, MemberOverview, MemberPeople, PeopleSection, PlanSection, TeamDesigns } from './sections';
import { useAccount } from '@/account/account';
import type { Act } from './shared';

/**
 * The team console (D-204): the team page (D-190, D-201, D-202) made into a
 * console with its own navigation, laid out like the admin console's: the
 * sections on the left, always showing; on a phone, a row of them across the
 * top that scrolls sideways.
 *
 * The owner found no way to manage a Team of 10 from the old page. Now:
 * - the owner and the team's admins have Overview (the plan, its end date and
 *   the seats used), People (members, roles, remove), Invitations (invite by
 *   email with a role, the waiting ones, withdraw), Team designs, Company
 *   domain (the owner only) and Plan and seats (renew, or change the number
 *   of seats, through the order form); an admin, who is a member too, can
 *   also leave;
 * - a member who cannot manage has Overview, People (everyone on the team
 *   and their role, read only: D-205), Team designs and Leave team, which
 *   the company domain lock may hold.
 *
 * Each section has its own address under `/team/` (./paths.ts
 * `TEAM_SECTIONS`), so `/team/people` can be shared and reloaded; `/team`
 * is the overview. Moving between them keeps the page and the answer
 * already loaded; focus goes to the section's heading.
 */

export type SectionId = 'overview' | (typeof TEAM_SECTIONS)[number];

type Section = { readonly id: SectionId; readonly label: string };

/** The sections this person has, in order. */
export function sectionsFor(context: TeamContext, data: Pick<TeamAnswer, 'team' | 'membership' | 'domainSetup'>): readonly Section[] {
  const manager = data.team !== null && can(context.role, 'invite');
  if (!manager) {
    return [
      { id: 'overview', label: 'Overview' },
      // Who they work with (D-205), read only.
      { id: 'people', label: 'People' },
      { id: 'designs', label: 'Team designs' },
      ...(data.membership !== null ? [{ id: 'leave', label: 'Leave team' } as const] : []),
    ];
  }
  const owner = context.role === 'owner';
  return [
    { id: 'overview', label: 'Overview' },
    { id: 'people', label: 'People' },
    { id: 'invitations', label: 'Invitations' },
    { id: 'designs', label: 'Team designs' },
    ...(owner && data.domainSetup !== null ? [{ id: 'domain', label: 'Company domain' } as const] : []),
    { id: 'plan', label: 'Plan and seats' },
    ...(data.membership !== null ? [{ id: 'leave', label: 'Leave team' } as const] : []),
  ];
}

/**
 * The section an address names: `/team` is the overview, `/team/people`
 * People. Any other address under `/team/`, or a section this person does
 * not have, is `missing` (D-231): said plainly, with the way back to the
 * overview, rather than the overview under the wrong address.
 */
export function sectionOf(pathname: string, sections: readonly Section[]): SectionId | 'missing' {
  const path = pathname.replace(/\/+$/, '');
  const id = path.startsWith('/team/') ? path.slice('/team/'.length) : 'overview';
  return sections.find((s) => s.id === id)?.id ?? 'missing';
}

export const sectionPath = (id: SectionId): string => (id === 'overview' ? '/team' : `/team/${id}`);

function subscribePath(listener: () => void): () => void {
  window.addEventListener('popstate', listener);
  window.addEventListener('ms:team-path', listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener('ms:team-path', listener);
  };
}

const readPath = (): string => location.pathname;

/** Goes to another of the console's sections without reloading the page. */
function goTo(path: string): void {
  if (location.pathname === path) return;
  history.pushState(history.state, '', path);
  window.dispatchEvent(new Event('ms:team-path'));
}

export function TeamConsole({ data, team, context, membership, onChange, onLeft }: {
  readonly data: TeamAnswer;
  readonly team: Team | null;
  readonly context: TeamContext;
  readonly membership: Membership | null;
  readonly onChange: (data: TeamAnswer) => void;
  readonly onLeft: (returnsTo: ReturnPlan, owner: string) => void;
}): React.JSX.Element {
  const sections = sectionsFor(context, data);
  const path = useSyncExternalStore(subscribePath, readPath, readPath);
  const current = sectionOf(path, sections);
  const manager = team !== null && can(context.role, 'invite');
  const owner = context.role === 'owner';
  const main = useRef<HTMLDivElement>(null);
  const shown = useRef<SectionId | 'missing' | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  // A new section: what was said about the last one goes, and focus goes to its heading.
  // Compared with the section last shown, not "after the first run", so React's
  // development double run of effects does not move focus on arrival.
  useEffect(() => {
    if (shown.current === current) return;
    const arriving = shown.current === null;
    shown.current = current;
    if (arriving) return;
    setSaid(null);
    main.current?.querySelector<HTMLElement>('[data-team-section-title]')?.focus();
  }, [current]);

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

  const label = current === 'missing' ? 'Page not found' : sections.find((s) => s.id === current)?.label ?? 'Overview';

  return (
    <div
      className="tc"
      data-team-console
      data-team-owner={owner && manager ? '' : undefined}
      data-team-admin={manager && !owner ? '' : undefined}
      onClick={(event) => {
        // A link to another section stays on the page: no reload, the answer already loaded is kept.
        const link = (event.target as Element).closest('a');
        if (link === null || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        const href = link.getAttribute('href') ?? '';
        if (href !== '/team' && !href.startsWith('/team/')) return;
        event.preventDefault();
        goTo(href);
      }}
    >
      <h1 id="team-title" className="lp-display lp-display--sm">{manager ? 'Manage your team' : 'Your team'}</h1>
      <div className="tc-body">
        <nav className="tc-nav" aria-label="Team sections">
          <ul>
            {sections.map((s) => (
              <li key={s.id}>
                <a href={sectionPath(s.id)} aria-current={current === s.id ? 'page' : undefined} data-team-nav={s.id}>{s.label}</a>
              </li>
            ))}
            {/* D-206: the team's messages live in the Inbox; a plain link, so it leaves the console. One name for it: Inbox (D-231). */}
            <li><a href="/inbox" data-team-messages-link>Inbox</a></li>
          </ul>
        </nav>
        <div className="tc-main" ref={main} data-team-section={current}>
          <h2 className="tc-h2" tabIndex={-1} data-team-section-title>{label}</h2>
          <p className="of-status tc-status" role="status" data-team-status>{said}</p>
          {current === 'missing' ? <SectionMissing /> : <SectionBody
            id={current}
            data={data}
            team={team}
            context={context}
            membership={membership}
            busy={busy}
            act={act}
            onChange={onChange}
            onLeft={onLeft}
          />}
        </div>
      </div>
    </div>
  );
}

/** An address under `/team/` that is not one of this person's sections (D-231), with the way back. */
function SectionMissing(): React.JSX.Element {
  return (
    <div data-team-section-missing>
      <p className="lp-lede">
        There is no such part of your team&apos;s page, or it is only for the team&apos;s owner and admins.
      </p>
      <div className="lp-actions"><a href="/team" className="ui-btn ui-btn--primary" data-team-overview-link>Team overview</a></div>
    </div>
  );
}

function SectionBody({ id, data, team, context, membership, busy, act, onChange, onLeft }: {
  readonly id: SectionId;
  readonly data: TeamAnswer;
  readonly team: Team | null;
  readonly context: TeamContext;
  readonly membership: Membership | null;
  readonly busy: boolean;
  readonly act: Act;
  readonly onChange: (data: TeamAnswer) => void;
  readonly onLeft: (returnsTo: ReturnPlan, owner: string) => void;
}): React.JSX.Element | null {
  const managed = team !== null && can(context.role, 'invite') ? team : null;
  const me = useAccount().account?.id ?? null;
  switch (id) {
    case 'overview':
      if (managed !== null) return <ManagerOverview team={managed} context={context} membership={membership} />;
      return membership !== null ? <MemberOverview membership={membership} /> : null;
    case 'people':
      return managed === null ? <MemberPeople people={data.people} me={me} /> : <PeopleSection team={managed} role={context.role} busy={busy} act={act} />;
    case 'invitations':
      return managed === null ? null : <InvitationsSection team={managed} role={context.role} busy={busy} act={act} />;
    case 'designs':
      return <TeamDesigns canShare={canEditTeamDesign(context.role, false)} />;
    case 'domain':
      return managed === null || data.domainSetup === null ? null : <DomainCard team={managed} setup={data.domainSetup} onChange={onChange} />;
    case 'plan':
      return managed === null ? null : <PlanSection team={managed} owner={context.role === 'owner'} />;
    case 'leave':
      return membership === null ? null : <LeaveCard membership={membership} onLeft={onLeft} />;
  }
}
