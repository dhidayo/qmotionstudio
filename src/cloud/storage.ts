/**
 * The storage panel's answer (D-223), `GET /api/cloud/storage`, in one place
 * for the Worker (server/cloud/storage.ts) and the site (the account page's
 * Storage panel and Home's notice). Pure and free of the DOM.
 *
 * What a design's size counts, everywhere it is shown: every version kept of
 * it, plus the photos, videos and sounds that only it uses. A file two
 * designs share is counted in neither, so each size is what deleting that one
 * design would free.
 */

/** How many of the largest designs the panel lists. */
export const LARGEST_LIMIT = 10;

/** A paid plan shows its designs at risk this many days before it ends, as its renewal reminders do. */
export const LAPSE_NOTICE_DAYS = 7;

export type StoredDesign = {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: number;
  /** Its versions plus the media only it uses. */
  readonly bytes: number;
};

/**
 * Designs the daily job would remove after a trial or paid plan ends with
 * more than Free's allowance stored (D-189), worked out by the very rule the
 * job runs (`planTrim`, server/cloud/store.ts).
 */
export type StorageRisk = {
  /** A 7-day trial, or a paid plan. */
  readonly kind: 'trial' | 'plan';
  /** The plan that ends or ended: Pro for a trial; for a paid plan, the one bought (a team's owner bought Team). */
  readonly plan: 'pro' | 'team';
  /** Whether it has ended already, or is about to. */
  readonly ended: boolean;
  /** When the trial or plan ends or ended (ms). */
  readonly endsAt: number;
  /** When the designs below are removed, if nothing changes (ms): 30 days after the end. */
  readonly trimAt: number;
  /** Free's allowance: what is kept. */
  readonly keepBytes: number;
  /** The designs that go, newest first. */
  readonly designs: readonly StoredDesign[];
  /** Their sizes added up. */
  readonly bytes: number;
};

export type StorageReport = {
  /** What counts against the allowance: on a team, everyone's files together. */
  readonly usedBytes: number;
  readonly limitBytes: number;
  /** This account's own files. */
  readonly ownBytes: number;
  /** The allowance is a team's, shared with others. */
  readonly sharedAllowance: boolean;
  readonly designCount: number;
  /** The account's own designs, largest first, at most `LARGEST_LIMIT`. */
  readonly largest: readonly StoredDesign[];
  /** Null when nothing is at risk. */
  readonly risk: StorageRisk | null;
};

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function parseDesign(value: unknown): StoredDesign | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v['id'] !== 'string' || typeof v['name'] !== 'string' || !isNumber(v['updatedAt']) || !isNumber(v['bytes'])) return null;
  return { id: v['id'], name: v['name'], updatedAt: v['updatedAt'], bytes: v['bytes'] };
}

function parseDesigns(value: unknown): StoredDesign[] | null {
  if (!Array.isArray(value)) return null;
  const out: StoredDesign[] = [];
  for (const item of value) {
    const design = parseDesign(item);
    if (design === null) return null;
    out.push(design);
  }
  return out;
}

function parseRisk(value: unknown): StorageRisk | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const designs = parseDesigns(v['designs']);
  if ((v['kind'] !== 'trial' && v['kind'] !== 'plan') || (v['plan'] !== 'pro' && v['plan'] !== 'team') || typeof v['ended'] !== 'boolean' || designs === null
    || !isNumber(v['endsAt']) || !isNumber(v['trimAt']) || !isNumber(v['keepBytes']) || !isNumber(v['bytes'])) return undefined;
  return { kind: v['kind'], plan: v['plan'], ended: v['ended'], endsAt: v['endsAt'], trimAt: v['trimAt'], keepBytes: v['keepBytes'], designs, bytes: v['bytes'] };
}

/** The server's answer, checked; null when it is not one. */
export function parseStorageReport(value: unknown): StorageReport | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const largest = parseDesigns(v['largest']);
  const risk = parseRisk(v['risk'] ?? null);
  if (largest === null || risk === undefined || !isNumber(v['usedBytes']) || !isNumber(v['limitBytes']) || !isNumber(v['ownBytes'])
    || !isNumber(v['designCount'])) return null;
  return {
    usedBytes: v['usedBytes'],
    limitBytes: v['limitBytes'],
    ownBytes: v['ownBytes'],
    sharedAllowance: v['sharedAllowance'] === true,
    designCount: v['designCount'],
    largest,
    risk,
  };
}

/**
 * Bytes in plain units, in the same thousands the plans' allowances use
 * (1 GB is 1,000,000,000 bytes, src/plans/catalogue.ts), so "0.8 GB of 1 GB"
 * adds up: "12 KB", "3.4 MB", "1.25 GB".
 */
export function formatBytes(n: number): string {
  const bytes = Math.max(0, n);
  if (bytes < 1_000_000) return `${String(Math.max(bytes === 0 ? 0 : 1, Math.round(bytes / 1000)))} KB`;
  // One decimal place, as the storage meter shows it (D-232): "312.0 MB of 1 GB".
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${trimmed(bytes / 1_000_000_000, 2)} GB`;
}

function trimmed(value: number, places: number): string {
  return String(Number(value.toFixed(places)));
}

/**
 * Where to keep everything: after a trial, order Pro; a team's owner renews
 * the team on its own page; anyone else chooses from the plans.
 */
export function renewLink(risk: Pick<StorageRisk, 'kind' | 'plan'>): { readonly href: string; readonly words: string } {
  if (risk.kind === 'trial') return { href: '/order?plan=pro&billing=monthly', words: 'Order Pro' };
  if (risk.plan === 'team') return { href: '/team/plan', words: 'Renew your team' };
  return { href: '/pricing', words: 'Renew your plan' };
}

/**
 * The words after "1.4 GB of 1 GB used": the share used, or, past the
 * allowance, by how much, so the overrun is never hidden behind "100%".
 */
export function usedNote(used: number, limit: number): string {
  return used > limit ? `${formatBytes(used - limit)} over` : `${String(usedPercent(used, limit))}%`;
}

/** How full, as a whole percentage from 0 to 100, for the bar. */
export function usedPercent(used: number, limit: number): number {
  if (limit <= 0) return used > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, Math.round((used / limit) * 100)));
}

/** "21 January 2027": a date in words, as British English writes it. */
export function longDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}
