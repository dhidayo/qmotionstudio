import { useEffect, useMemo, useState } from 'react';
import { isDevAccount, useAccount, wasSignedIn, type Account } from '@/account/account';
import { listSummaries, type DesignSummary } from '@/persist/summaries';
import { cloudApi } from '@/cloud/api';
import { teamApi } from '@/cloud/teamApi';
import type { CloudProjectSummary } from '@/cloud/rules';
import type { TeamDesignSummary } from '@/cloud/teamDesigns';
import { deviceCloudFacts } from '@/cloud/sync';
import { mergeDesigns, type HomeDesign } from '@/home/designs';

/**
 * The switcher's designs (D-222), read the way Home reads them (D-216,
 * src/home/useHome.ts) and merged by the same `mergeDesigns`: this device's
 * at once, the account's and the team's shared designs after, each in its own
 * request so one slow answer never holds up the rest. The shared designs are
 * the team's one list (`teamApi.designs`), the one Home shows; there is no
 * second copy of it here. Read each time the switcher opens, never kept.
 */

export type SharedState =
  /** Not on a team, or not signed in: no shared designs to show. */
  | { readonly state: 'none' }
  | { readonly state: 'waiting' }
  | { readonly state: 'away' }
  | { readonly state: 'ready'; readonly designs: readonly TeamDesignSummary[] };

export type SwitcherDesigns = {
  readonly account: Account | null;
  /** Signed in, or a browser that was and is waiting for the account: where a design is saved is worth saying. */
  readonly labels: boolean;
  /** The person's own designs, merged and in time order; null until this device's list is read. */
  readonly designs: readonly HomeDesign[] | null;
  /** The account's own list, for a design whose newer copy is there; null when not asked or not answered. */
  readonly cloud: readonly CloudProjectSummary[] | null;
  readonly shared: SharedState;
  /** The account could not be reached: its designs and the team's are missing for now. */
  readonly away: boolean;
};

function offline(result: { readonly ok: false; readonly code: string }): boolean {
  return result.code === 'OFFLINE' || result.code === 'UNREACHABLE';
}

export function useSwitcherDesigns(): SwitcherDesigns {
  const state = useAccount();
  const account = state.status === 'signed-in' ? state.account : null;
  const serverId = account !== null && !isDevAccount() ? account.id : null;
  const onTeam = serverId !== null && account?.plan === 'team';
  const labels = account !== null || (state.status === 'checking' && wasSignedIn());

  const [device, setDevice] = useState<{ readonly list: readonly DesignSummary[]; readonly teamCopies: ReadonlySet<string>; readonly synced: ReadonlyMap<string, number> } | null>(null);
  useEffect(() => {
    const run = { alive: true };
    void (async () => {
      try {
        const [list, facts] = await Promise.all([listSummaries(), deviceCloudFacts(serverId).catch(() => ({ teamCopies: new Set<string>(), synced: new Map<string, number>() }))]);
        if (run.alive) setDevice({ list, teamCopies: facts.teamCopies, synced: facts.synced });
      } catch (error: unknown) {
        console.error('Could not read the designs on this device.', error);
        if (run.alive) setDevice({ list: [], teamCopies: new Set(), synced: new Map() });
      }
    })();
    return () => { run.alive = false; };
  }, [serverId]);

  const [cloud, setCloud] = useState<readonly CloudProjectSummary[] | null>(null);
  const [cloudAway, setCloudAway] = useState(false);
  useEffect(() => {
    if (serverId === null) return undefined;
    let alive = true;
    void cloudApi.projects().then((result) => {
      if (!alive) return;
      if (result.ok) setCloud(result.data.projects);
      else setCloudAway(offline(result));
    });
    return () => { alive = false; };
  }, [serverId]);

  const [shared, setShared] = useState<SharedState>({ state: 'waiting' });
  useEffect(() => {
    if (!onTeam) return undefined;
    let alive = true;
    void teamApi.designs().then((result) => {
      if (!alive) return;
      if (result.ok) setShared(result.data.team === null ? { state: 'none' } : { state: 'ready', designs: result.data.designs });
      else setShared(offline(result) ? { state: 'away' } : { state: 'none' });
    });
    return () => { alive = false; };
  }, [onTeam]);

  const sharedNow: SharedState = onTeam ? shared : { state: 'none' };
  const sharedList = sharedNow.state === 'ready' ? sharedNow.designs : null;
  const accountId = account?.id ?? null;
  const designs = useMemo(() => {
    if (device === null) return null;
    const mine = new Set((sharedList ?? []).filter((d) => d.ownerId === accountId).map((d) => d.projectId));
    return mergeDesigns({
      signedIn: labels,
      device: device.list.filter((summary) => !device.teamCopies.has(summary.id)),
      account: serverId === null ? null : cloud,
      synced: device.synced,
      shared: mine,
    });
  }, [device, sharedList, accountId, serverId, cloud, labels]);

  return {
    account,
    labels,
    designs,
    cloud: serverId === null ? null : cloud,
    shared: sharedNow,
    away: serverId !== null && (cloudAway || sharedNow.state === 'away'),
  };
}
