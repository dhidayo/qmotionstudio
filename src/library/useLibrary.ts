import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHome, type HomeData } from '@/home/useHome';
import { libraryApi } from './api';
import { buildLibrary, planCarry, type LibraryDesign } from './model';
import { forgetDeviceStars, setDeviceStar, useDeviceStars } from './stars';

/**
 * The library's data (D-219): Home's own gathering (`useHome`: this
 * device's designs at once, the account's and the team's after), so the
 * two pages list a design the same way, plus the stars. Signed in, a star
 * is kept in the account and a change shows at once, before it answers;
 * signed out it is kept on this device. Stars this device kept are carried
 * into the account once its designs are there.
 */

export type LibraryData = {
  readonly home: HomeData;
  /** Every design the person can open, unsorted; null until this device's list is read. */
  readonly designs: readonly LibraryDesign[] | null;
  /** Stars and unstars a design; resolves to what to tell the person. */
  readonly toggleStar: (design: LibraryDesign) => Promise<string>;
};

export function useLibrary(): LibraryData {
  const home = useHome();
  const stars = useDeviceStars();
  const [pending, setPending] = useState<ReadonlyMap<string, boolean>>(new Map());
  const server = home.viewer.status === 'signed-in' && home.viewer.server;
  const account = server && home.cloud.state === 'ready' ? home.cloud.data : null;
  const teamAnswer = home.team?.state === 'ready' ? home.team.data : null;
  const me = home.viewer.status === 'signed-in' ? home.viewer.account.id : null;

  // Stars kept here, carried into the account once their designs are there; once a list.
  const carried = useRef<readonly unknown[] | null>(null);
  useEffect(() => {
    if (account === null || carried.current === account) return;
    carried.current = account;
    const plan = planCarry(stars, account);
    forgetDeviceStars(plan.drop);
    if (plan.send.length === 0) return;
    void libraryApi.carry(plan.send.slice(0, 500)).then((result) => {
      if (!result.ok) return;
      setPending((known) => new Map([...known, ...plan.send.map((id) => [id, true] as const)]));
      forgetDeviceStars(plan.send);
    });
  }, [account, stars]);

  const designs = useMemo(() => {
    if (home.designs === null) return null;
    const sharedIds = new Set((teamAnswer?.designs ?? []).filter((d) => d.ownerId === me).map((d) => d.projectId));
    return buildLibrary({
      own: home.designs,
      account,
      sharedIds,
      team: teamAnswer?.designs ?? null,
      me,
      viewer: teamAnswer?.team?.role === 'viewer',
      deviceById: home.deviceById,
      deviceStars: stars,
      pendingStars: pending,
    });
  }, [home.designs, home.deviceById, account, teamAnswer, me, stars, pending]);

  const toggleStar = useCallback(async (design: LibraryDesign): Promise<string> => {
    const next = !design.starred;
    const done = next ? `Starred “${design.name}”.` : `Took the star off “${design.name}”.`;
    if (!server || !design.inAccount) {
      setDeviceStar(design.id, next);
      return done;
    }
    setPending((known) => new Map(known).set(design.id, next));
    const result = next ? await libraryApi.star(design.id) : await libraryApi.unstar(design.id);
    if (result.ok) {
      forgetDeviceStars([design.id]);
      return done;
    }
    setPending((known) => { const back = new Map(known); back.delete(design.id); return back; });
    return result.code === 'OFFLINE' || result.code === 'UNREACHABLE'
      ? 'You’re not connected, so the star was not changed. Try again once you’re connected.'
      : 'Could not change the star. Try again.';
  }, [server]);

  return { home, designs, toggleStar };
}
