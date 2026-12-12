import { Avatar } from '@/account/Avatar';
import type { Membership, Result, ReturnPlan, TeamAnswer } from '@/orders/api';

/**
 * What the team console's sections share (D-201, D-204): the words for
 * dates, roles, plans and people, and how a change is made and said.
 */

/** A name worth showing beside the address: not empty, and not the address again. */
export function named(name: string, email: string): boolean {
  return name.trim() !== '' && name.trim().toLowerCase() !== email.toLowerCase();
}

export const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const article = (word: string): string => (/^[AEIOU]/i.test(word) ? 'an' : 'a');

/** "your own Pro plan, until 3 January 2027", or "the Free plan". */
export function returnWords(back: ReturnPlan): string {
  if (back.plan === 'free') return 'the Free plan';
  return `your own ${back.plan === 'pro' ? 'Pro' : 'Team'} plan${back.endsAt === null ? '' : `, until ${day.format(back.endsAt)}`}`;
}

export function ownerLabel(m: Pick<Membership, 'ownerName' | 'ownerEmail'>): string {
  return named(m.ownerName, m.ownerEmail) ? m.ownerName : m.ownerEmail;
}

/** A person in a list: their avatar (D-204), their name, and their address beside it. */
export function PersonName({ id, name, email, image }: { readonly id: string; readonly name: string; readonly email: string; readonly image?: string | null | undefined }): React.JSX.Element {
  return (
    <span className="tc-person">
      <Avatar person={{ id, name, email, image: image ?? null }} size={32} />
      <span className="min-w-0">
        <strong>{named(name, email) ? name : email}</strong>
        {named(name, email) && <span className="of-hint"> {email}</span>}
      </span>
    </span>
  );
}

/** The licence line for someone on the team, active or ended. */
export function LicenceLine({ active, endsAt, owner }: { readonly active: boolean; readonly endsAt: number | null; readonly owner: boolean }): React.JSX.Element {
  if (active) {
    return <>Everyone on the team has a full Pro licence{endsAt !== null && <>, until {day.format(endsAt)}</>}: no watermark, Pro designs, longer videos and pictures up to 4K.</>;
  }
  const when = endsAt === null ? '' : ` on ${day.format(endsAt)}`;
  return owner
    ? <span data-team-ended>Your team’s licence ended{when}. Everyone on it is on Free until you renew it, and Pro designs cannot be exported. <a href="/team/plan">Renew your team</a>.</span>
    : <span data-team-ended>The team’s licence ended{when}, so Pro designs cannot be exported. Ask your team owner to renew it.</span>;
}

/** A change to the team, and what is said after it: the console's one status line. */
export type Act = (run: () => Promise<Result<TeamAnswer>>, done: string) => Promise<boolean>;
