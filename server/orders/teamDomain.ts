import { emailDomain, isPublicEmailDomain, verificationRecordName, verificationRecordValue } from '../../src/orders/teamDomain';
import type { D1Database } from '../env';

/**
 * A team's company domain in D1 (D-201): the table `team_domain`
 * (server/migrations/0600_team_admin.sql), one row an owner.
 *
 * 1. Claim: only the domain of the owner's own sign-in address, and never a
 *    public provider's. A fresh random token is made for the TXT record.
 * 2. Verify: the Worker looks the record up through DNS over HTTPS. The
 *    lookup is a dependency (`TxtLookup`) so the tests never touch the
 *    network. A domain is proved by one team at most.
 * 3. Lock: once proved, the owner may keep members on that domain from
 *    leaving. Turning it off, or the team plan ending, frees them.
 */

export type TeamDomainState = {
  readonly domain: string;
  readonly verifiedAt: number | null;
  readonly lockMembers: boolean;
  readonly createdAt: number;
  readonly checkedAt: number | null;
};

type Row = { owner_id: string; domain: string; verify_token: string; verified_at: number | null; lock_members: number; created_at: number; checked_at: number | null };

function toState(row: Row): TeamDomainState {
  return { domain: row.domain, verifiedAt: row.verified_at, lockMembers: row.lock_members === 1, createdAt: row.created_at, checkedAt: row.checked_at };
}

async function rowOf(db: D1Database, ownerId: string): Promise<Row | null> {
  return db.prepare('SELECT owner_id, domain, verify_token, verified_at, lock_members, created_at, checked_at FROM team_domain WHERE owner_id = ?')
    .bind(ownerId).first<Row>();
}

export async function domainOf(db: D1Database, ownerId: string): Promise<TeamDomainState | null> {
  const row = await rowOf(db, ownerId);
  return row === null ? null : toState(row);
}

/** The TXT record the owner adds, for the owner's eyes only. */
export async function domainRecordOf(db: D1Database, ownerId: string): Promise<{ readonly name: string; readonly value: string } | null> {
  const row = await rowOf(db, ownerId);
  return row === null ? null : { name: verificationRecordName(row.domain), value: verificationRecordValue(row.verify_token) };
}

/** Whether a member with this address is kept on the team by its owner's domain lock now. */
export function lockHolds(domain: TeamDomainState | null, teamActive: boolean, memberEmail: string): boolean {
  return teamActive && domain !== null && domain.verifiedAt !== null && domain.lockMembers && emailDomain(memberEmail) === domain.domain;
}

export type DomainRefusal = 'no-domain' | 'public-provider' | 'not-own-domain' | 'taken' | 'no-claim' | 'not-verified' | 'no-record' | 'lookup-failed';

export const DOMAIN_REFUSALS: Readonly<Record<DomainRefusal, string>> = {
  'no-domain': 'Your sign-in address has no domain we can read.',
  'public-provider': 'Your sign-in address is with a public email provider, so there is no company domain to claim. Sign in with your work address to use this.',
  'not-own-domain': 'You can only claim the domain of the address you sign in with.',
  taken: 'Another team has already proved this domain.',
  'no-claim': 'Claim your company domain first.',
  'not-verified': 'Verify the domain before keeping members on the team.',
  'no-record': 'We could not find the TXT record yet. Check it was added exactly as shown; DNS changes can take up to an hour to appear.',
  'lookup-failed': 'We could not reach DNS to check the record. Try again in a few minutes.',
};

function randomToken(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Claims the domain of the owner's own address. A domain the owner names
 * must be that one. Claiming the same domain again keeps the record as it
 * was; another domain starts again, unproved and unlocked.
 */
export async function claimDomain(
  db: D1Database,
  owner: { readonly id: string; readonly email: string },
  requested: string | null,
  now: number,
  isPublic: (domain: string) => boolean = isPublicEmailDomain,
):
  Promise<{ readonly ok: true; readonly domain: TeamDomainState; readonly changed: boolean } | { readonly ok: false; readonly reason: DomainRefusal }> {
  const own = emailDomain(owner.email);
  if (own === null) return { ok: false, reason: 'no-domain' };
  if (requested !== null && requested.trim().toLowerCase().replace(/\.$/, '') !== own) return { ok: false, reason: 'not-own-domain' };
  if (isPublic(own)) return { ok: false, reason: 'public-provider' };
  const taken = await db.prepare('SELECT 1 AS x FROM team_domain WHERE domain = ? AND verified_at IS NOT NULL AND owner_id <> ?').bind(own, owner.id).first();
  if (taken !== null) return { ok: false, reason: 'taken' };
  const existing = await rowOf(db, owner.id);
  if (existing !== null && existing.domain === own) return { ok: true, domain: toState(existing), changed: false };
  await db.prepare('DELETE FROM team_domain WHERE owner_id = ?').bind(owner.id).run();
  await db.prepare('INSERT INTO team_domain (owner_id, domain, verify_token, verified_at, lock_members, created_at, checked_at) VALUES (?, ?, ?, NULL, 0, ?, NULL)')
    .bind(owner.id, own, randomToken(), now).run();
  const row = await rowOf(db, owner.id);
  if (row === null) throw new Error('The domain claim went missing.');
  return { ok: true, domain: toState(row), changed: true };
}

/** Gives up the claim: the record, the proof and the lock go with it. */
export async function removeDomain(db: D1Database, ownerId: string): Promise<boolean> {
  return (await db.prepare('DELETE FROM team_domain WHERE owner_id = ?').bind(ownerId).run()).meta.changes === 1;
}

/** The TXT strings at a DNS name. Throws when the name could not be looked up at all. */
export type TxtLookup = (name: string) => Promise<readonly string[]>;

/** A TXT record's data as DNS over HTTPS gives it: one or more quoted strings, joined. */
export function txtText(data: string): string {
  const parts = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => (m[1] ?? '').replace(/\\(.)/g, '$1'));
  return parts.length > 0 ? parts.join('') : data.trim();
}

/** Cloudflare's DNS over HTTPS, JSON form. NXDOMAIN is no records, not a failure. */
export function dnsOverHttps(fetcher: typeof fetch): TxtLookup {
  return async (name) => {
    const response = await fetcher(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`, { headers: { accept: 'application/dns-json' } });
    if (!response.ok) throw new Error(`DNS over HTTPS answered ${response.status}.`);
    const body = await response.json() as { Status?: unknown; Answer?: unknown };
    if (body.Status === 3) return [];
    if (body.Status !== 0) throw new Error('DNS over HTTPS could not answer.');
    const answers = Array.isArray(body.Answer) ? body.Answer as { type?: unknown; data?: unknown }[] : [];
    return answers.filter((a) => a.type === 16 && typeof a.data === 'string').map((a) => txtText(a.data as string));
  };
}

/** Looks the record up and, if it holds the token, marks the domain proved. */
export async function verifyDomain(db: D1Database, ownerId: string, lookup: TxtLookup, now: number):
  Promise<{ readonly ok: true; readonly domain: TeamDomainState } | { readonly ok: false; readonly reason: DomainRefusal }> {
  const row = await rowOf(db, ownerId);
  if (row === null) return { ok: false, reason: 'no-claim' };
  if (row.verified_at !== null) return { ok: true, domain: toState(row) };
  await db.prepare('UPDATE team_domain SET checked_at = ? WHERE owner_id = ?').bind(now, ownerId).run();
  let found: readonly string[];
  try {
    found = await lookup(verificationRecordName(row.domain));
  } catch {
    return { ok: false, reason: 'lookup-failed' };
  }
  const wanted = verificationRecordValue(row.verify_token);
  if (!found.some((text) => text.trim() === wanted)) return { ok: false, reason: 'no-record' };
  const taken = await db.prepare('SELECT 1 AS x FROM team_domain WHERE domain = ? AND verified_at IS NOT NULL AND owner_id <> ?').bind(row.domain, ownerId).first();
  if (taken !== null) return { ok: false, reason: 'taken' };
  try {
    await db.prepare('UPDATE team_domain SET verified_at = ? WHERE owner_id = ? AND verified_at IS NULL').bind(now, ownerId).run();
  } catch {
    // Another team proved it in the same moment: the unique index decides.
    return { ok: false, reason: 'taken' };
  }
  const after = await rowOf(db, ownerId);
  if (after === null) return { ok: false, reason: 'no-claim' };
  return { ok: true, domain: toState(after) };
}

/** Turns the lock on or off; on needs the domain proved. */
export async function setDomainLock(db: D1Database, ownerId: string, lock: boolean):
  Promise<{ readonly ok: true; readonly domain: TeamDomainState; readonly changed: boolean } | { readonly ok: false; readonly reason: DomainRefusal }> {
  const row = await rowOf(db, ownerId);
  if (row === null) return { ok: false, reason: 'no-claim' };
  if (lock && row.verified_at === null) return { ok: false, reason: 'not-verified' };
  const changed = (row.lock_members === 1) !== lock;
  if (changed) await db.prepare('UPDATE team_domain SET lock_members = ? WHERE owner_id = ?').bind(lock ? 1 : 0, ownerId).run();
  return { ok: true, domain: { ...toState(row), lockMembers: lock }, changed };
}
