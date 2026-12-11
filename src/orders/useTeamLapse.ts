import { useEffect, useState } from 'react';
import { useAccount } from '@/account/account';
import { teamEndedAt, type TeamLapse } from './teamLapse';

/** Whether this account owns its team, asked of the server once per account; null until known. */
const ownerCache = new Map<string, boolean>();

/**
 * The signed-in account's ended team licence, or null. Whether they own the
 * team is asked of `/api/team` once; until it answers (or if it cannot) the
 * member's words are used, which are right for everyone but the one owner.
 */
export function useTeamLapse(now: number = Date.now()): TeamLapse | null {
  const state = useAccount();
  const account = state.status === 'signed-in' ? state.account : null;
  const endedAt = teamEndedAt(account, now);
  const id = account?.id ?? null;
  const [owner, setOwner] = useState<boolean | null>(() => (id === null ? null : ownerCache.get(id) ?? null));

  useEffect(() => {
    if (endedAt === null || id === null) return;
    const known = ownerCache.get(id);
    if (known !== undefined) { setOwner(known); return; }
    let alive = true;
    void import('./api').then(({ fetchTeam }) => fetchTeam()).then((result) => {
      if (!result.ok) return;
      const isOwner = result.data.context?.role === 'owner';
      ownerCache.set(id, isOwner);
      if (alive) setOwner(isOwner);
    });
    return () => { alive = false; };
  }, [endedAt, id]);

  return endedAt === null ? null : { endedAt, owner: owner === true };
}
