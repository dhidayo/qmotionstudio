import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isDevAccount, useAccount, wasSignedIn, type Account } from '@/account/account';
import type { DesignSummary } from '@/persist/summaries';
import { cloudApi, isOffline, type CloudFailure } from '@/cloud/api';
import { teamApi } from '@/cloud/teamApi';
import { applyTeamAnswer, loadTeamLinks } from '@/cloud/teamLinks';
import type { CloudProjectSummary, CloudUsage } from '@/cloud/rules';
import type { TeamDesignsAnswer } from '@/cloud/teamDesigns';
import { messagesApi } from '@/messages/api';
import type { InboxAnswer } from '@/messages/rules';
import { useUnread } from '@/messages/unread';
import { mergeDesigns, type HomeDesign } from './designs';
import { earlyDeviceRead, forgetEarlyDeviceRead, readDevice, type DeviceRead } from './deviceRead';

/**
 * Home's data (D-216): this device's designs first, read from IndexedDB and
 * shown at once; the account's list, the team's designs, the Inbox's
 * mentions and the storage line after, each in its own request so one slow
 * or missing answer never holds up the rest. Nothing here marks anything
 * read, and nothing is counted or sent anywhere about the visit.
 */

/** An answer from the server: on its way, here, unreachable (no connection), or refused. */
export type Remote<T> =
  | { readonly state: 'waiting' }
  | { readonly state: 'ready'; readonly data: T }
  | { readonly state: 'away' }
  | { readonly state: 'failed'; readonly message: string };

const WAITING = { state: 'waiting' } as const;

function remoteOf<T>(result: { readonly ok: true; readonly data: T } | CloudFailure | { readonly ok: false; readonly code: string; readonly message: string }): Remote<T> {
  if (result.ok) return { state: 'ready', data: result.data };
  if (('body' in result && isOffline(result)) || result.code === 'OFFLINE' || result.code === 'UNREACHABLE') return { state: 'away' };
  return { state: 'failed', message: result.message };
}

export type Viewer =
  | { readonly status: 'checking' }
  | { readonly status: 'signed-out' }
  | { readonly status: 'signed-in'; readonly account: Account; readonly server: boolean };

export type HomeData = {
  readonly viewer: Viewer;
  /** Signed in, or a browser that was and is waiting for the account. */
  readonly ownLabels: boolean;
  /** The person's own designs, merged and in time order; null until this device's list is read. */
  readonly designs: readonly HomeDesign[] | null;
  /** Every design on this device by id, team copies included, for their pictures. */
  readonly deviceById: ReadonlyMap<string, DesignSummary>;
  readonly cloud: Remote<readonly CloudProjectSummary[]>;
  /** Null: not on a team (or not signed in), so no team sections. */
  readonly team: Remote<TeamDesignsAnswer> | null;
  readonly inbox: Remote<InboxAnswer> | null;
  readonly usage: Remote<CloudUsage> | null;
  /** Read this device's designs and the account's list again (after a back-up). */
  readonly refresh: () => void;
  /** Takes an item off For you once it was marked read. */
  readonly dropInboxItem: (kind: string, id: string) => void;
  /** Undoes `dropInboxItem` when the server did not take the read mark. */
  readonly keepInboxItem: (kind: string, id: string) => void;
};

export function useHome(): HomeData {
  const state = useAccount();
  const viewer: Viewer = state.status === 'signed-in'
    ? { status: 'signed-in', account: state.account, server: !isDevAccount() }
    : state.status === 'checking' && wasSignedIn() ? { status: 'checking' } : { status: 'signed-out' };
  const accountId = viewer.status === 'signed-in' ? viewer.account.id : null;
  const serverId = viewer.status === 'signed-in' && viewer.server ? viewer.account.id : null;
  const onTeam = viewer.status === 'signed-in' && viewer.server && viewer.account.plan === 'team';
  const ownLabels = viewer.status !== 'signed-out';

  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => { setRevision((n) => n + 1); }, []);

  // The Bin (D-220) brought into line with the account, when Home or the library opens and when someone signs in:
  // designs binned or deleted on another device leave this one, and the 30 days are kept. Then read again.
  useEffect(() => {
    let alive = true;
    void import('@/library/binActions')
      .then(({ syncBin }) => syncBin())
      .then((answer) => { if (alive && answer !== null) refresh(); })
      .catch((error: unknown) => { console.warn('Could not bring the Bin up to date.', error); });
    return () => { alive = false; };
  }, [serverId, refresh]);

  // This device: at once, and again whenever the tab comes back (a design may have changed in the studio).
  // The first state is the read made while the page's code loaded (D-236), so the page never draws placeholders first.
  const [device, setDevice] = useState<DeviceRead | null>(() => earlyDeviceRead(serverId));
  const readEarly = useRef(device !== null);
  useEffect(() => {
    forgetEarlyDeviceRead();
    if (readEarly.current) {
      readEarly.current = false;
      return undefined;
    }
    const run = { alive: true };
    void (async () => {
      try {
        const read = await readDevice(serverId);
        if (run.alive) setDevice(read);
      } catch (error: unknown) {
        console.error('Could not read the designs on this device.', error);
        if (run.alive) setDevice({ list: [], teamCopies: new Set(), synced: new Map() });
      }
    })();
    return () => { run.alive = false; };
  }, [serverId, revision]);
  useEffect(() => {
    const shown = (): void => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', shown);
    return () => { document.removeEventListener('visibilitychange', shown); };
  }, [refresh]);

  // The account's own designs, and its storage.
  const [cloud, setCloud] = useState<Remote<readonly CloudProjectSummary[]>>(WAITING);
  const [usage, setUsage] = useState<Remote<CloudUsage>>(WAITING);
  useEffect(() => {
    if (serverId === null) return undefined;
    let alive = true;
    void cloudApi.projects().then((result) => { if (alive) setCloud(remoteOf(result.ok ? { ok: true, data: result.data.projects } : result)); });
    void cloudApi.usage().then((result) => { if (alive) setUsage(remoteOf(result)); });
    return () => { alive = false; };
  }, [serverId, revision]);

  // The team's shared designs (D-202), and this device's links brought up to date with them.
  const [team, setTeam] = useState<Remote<TeamDesignsAnswer>>(WAITING);
  useEffect(() => {
    if (!onTeam || serverId === null) return undefined;
    const run = { alive: true };
    void (async () => {
      const result = await teamApi.designs();
      if (!run.alive) return;
      setTeam(remoteOf(result));
      if (result.ok) {
        await loadTeamLinks(serverId);
        await applyTeamAnswer(result.data).catch(() => []);
        // The links may have changed which designs are team copies: read this device again.
        refresh();
      }
    })();
    return () => { run.alive = false; };
  }, [onTeam, serverId, refresh]);

  // The Inbox's mentions and comments, asked again whenever the unread count moves (its own polling rhythm, D-206).
  const unread = useUnread(onTeam ? serverId : null)?.total ?? null;
  const [inbox, setInbox] = useState<Remote<InboxAnswer>>(WAITING);
  useEffect(() => {
    if (!onTeam) return undefined;
    let alive = true;
    void messagesApi.inbox().then((result) => { if (alive) setInbox(remoteOf(result)); });
    return () => { alive = false; };
  }, [onTeam, unread]);

  const dropInboxItem = useCallback((kind: string, id: string) => {
    setInbox((known) => (known.state !== 'ready' ? known : {
      state: 'ready',
      data: { ...known.data, unread: Math.max(0, known.data.unread - 1), items: known.data.items.map((item) => (item.kind === kind && item.id === id ? { ...item, unread: false } : item)) },
    }));
  }, []);
  const keepInboxItem = useCallback((kind: string, id: string) => {
    setInbox((known) => (known.state !== 'ready' ? known : {
      state: 'ready',
      data: { ...known.data, unread: known.data.unread + 1, items: known.data.items.map((item) => (item.kind === kind && item.id === id ? { ...item, unread: true } : item)) },
    }));
  }, []);

  const teamData = team.state === 'ready' ? team.data : null;
  const cloudList = serverId !== null && cloud.state === 'ready' ? cloud.data : null;
  const designs = useMemo(() => {
    if (device === null) return null;
    const shared = new Set((teamData?.designs ?? []).filter((d) => d.ownerId === accountId).map((d) => d.projectId));
    return mergeDesigns({
      signedIn: ownLabels,
      device: device.list.filter((summary) => !device.teamCopies.has(summary.id)),
      account: cloudList,
      synced: device.synced,
      shared,
    });
  }, [device, teamData, accountId, cloudList, ownLabels]);
  const deviceById = useMemo(() => new Map((device?.list ?? []).map((summary) => [summary.id, summary])), [device]);

  return {
    viewer,
    ownLabels,
    designs,
    deviceById,
    cloud: serverId === null ? (viewer.status === 'signed-in' ? { state: 'failed', message: '' } : WAITING) : cloud,
    team: onTeam ? (teamData !== null && teamData.team === null ? null : team) : null,
    inbox: onTeam ? inbox : null,
    usage: serverId === null ? null : usage,
    refresh,
    dropInboxItem,
    keepInboxItem,
  };
}
