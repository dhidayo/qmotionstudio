import { getAccountState, isDevAccount } from '@/account/account';
import { deviceCloudFacts } from '@/cloud/sync';
import { listSummaries, type DesignSummary } from '@/persist/summaries';

/**
 * This device's designs, as Home and the library read them (D-216, D-219):
 * the list kept in this browser, and what the browser knows of their copies
 * in the account (team copies are left out; back-up times are shown).
 *
 * The page reads them while its code is still loading (D-236), so its first
 * picture already holds them. Drawn first with empty placeholders and then
 * with the real list, the page jumped: on a phone with no designs yet, the
 * footer leapt up from under the screen.
 */
export type DeviceRead = {
  readonly list: readonly DesignSummary[];
  readonly teamCopies: ReadonlySet<string>;
  readonly synced: ReadonlyMap<string, number>;
};

/** Read the list and the facts, for the person signed in to the server (`serverId`) or for no one. */
export async function readDevice(serverId: string | null): Promise<DeviceRead> {
  const [list, facts] = await Promise.all([
    listSummaries(),
    deviceCloudFacts(serverId).catch(() => ({ teamCopies: new Set<string>(), synced: new Map<string, number>() })),
  ]);
  return { list, teamCopies: facts.teamCopies, synced: facts.synced };
}

/** Who Home reads the facts for: the person signed in to the server, never the development stand-in. */
export function serverAccountId(): string | null {
  const state = getAccountState();
  return state.status === 'signed-in' && !isDevAccount() ? state.account.id : null;
}

let early: { readonly serverId: string | null; readonly value: DeviceRead } | null = null;

/**
 * Started by the site's start-up (src/landing/boot.tsx) for Home and the
 * library, beside the page's own code. A failed read is left to the page,
 * which reads again and says so as before.
 */
export async function readDeviceEarly(): Promise<void> {
  const serverId = serverAccountId();
  try {
    early = { serverId, value: await readDevice(serverId) };
  } catch {
    early = null;
  }
}

/**
 * The early read, when it was for the same person: the page's first state.
 * Null when there was none, or someone signed in or out in the meantime.
 */
export function earlyDeviceRead(serverId: string | null): DeviceRead | null {
  return early !== null && early.serverId === serverId ? early.value : null;
}

/** Once the page has taken its first state, later reads are always fresh. */
export function forgetEarlyDeviceRead(): void {
  early = null;
}
