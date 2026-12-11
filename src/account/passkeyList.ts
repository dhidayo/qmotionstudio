/**
 * The account's own passkeys in the account menu (D-192): how many, each
 * one's name and when it was added, and renaming or removing one.
 *
 * Better Auth's passkey routes (`/passkey/list-user-passkeys`,
 * `update-passkey`, `delete-passkey`, called from api.ts), through the
 * Worker's list (server/app.ts). Only the words and checks are here, so the
 * menu carries them without the account calls. The server's rules stand: an admin's last passkey cannot
 * be removed (`LAST_PASSKEY`), and its sentence is the one shown. Anyone
 * else can remove every passkey, as a code by email still signs them in.
 *
 * Better Auth keeps no "last used" date for a passkey, so none is shown.
 */

export type PasskeySummary = {
  readonly id: string;
  readonly name: string | null;
  /** When it was added, in ms, or null when the server's date cannot be read. */
  readonly createdAt: number | null;
  /** Kept in a synced store (a phone's or a password manager's), or on this one device. */
  readonly synced: boolean;
};

/** The longest name kept; the server takes any length, the menu shows one line. */
export const PASSKEY_NAME_MAX = 60;

function millis(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/** The server's list, as far as the menu needs it: oldest first, anything odd left out. */
export function toPasskeys(raw: unknown): PasskeySummary[] {
  if (!Array.isArray(raw)) return [];
  const out: PasskeySummary[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const p = item as Record<string, unknown>;
    if (typeof p['id'] !== 'string' || p['id'] === '') continue;
    const name = typeof p['name'] === 'string' && p['name'].trim() !== '' ? p['name'].trim() : null;
    out.push({
      id: p['id'],
      name,
      createdAt: millis(p['createdAt']),
      synced: p['backedUp'] === true || p['backedUp'] === 1 || p['deviceType'] === 'multiDevice',
    });
  }
  return out.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
}

/** What the list calls a passkey: its name, or "Passkey" when it has none. */
export function passkeyLabel(passkey: PasskeySummary): string {
  return passkey.name ?? 'Passkey';
}

/** "Added 9 Dec 2026 · Synced", the line under a passkey's name. */
export function passkeyDetail(passkey: PasskeySummary): string {
  const day = passkey.createdAt === null
    ? 'Added on an unknown day'
    : `Added ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(passkey.createdAt)}`;
  return `${day} · ${passkey.synced ? 'Synced across your devices' : 'This device only'}`;
}

/** The count beside "Passkeys": "None yet", "1", "3". */
export function passkeyCount(count: number | null): string {
  if (count === null) return '…';
  return count === 0 ? 'None yet' : String(count);
}

/** A typed name, checked: the name to save, or the sentence saying what is wrong. */
export function checkPasskeyName(typed: string): { readonly ok: true; readonly name: string } | { readonly ok: false; readonly message: string } {
  const name = typed.trim().replace(/\s+/g, ' ');
  if (name === '') return { ok: false, message: 'Type a name, such as "My phone".' };
  if (name.length > PASSKEY_NAME_MAX) return { ok: false, message: `Keep the name to ${String(PASSKEY_NAME_MAX)} characters or fewer.` };
  return { ok: true, name };
}

/**
 * What removing a passkey will mean, said before it happens. An admin's last
 * passkey is the server's to refuse; this only warns.
 */
export function removalNote(passkeys: number, admin: boolean): string {
  if (passkeys <= 1 && admin) return 'This is your last passkey. The admin console needs one, so it cannot be removed until you add another.';
  if (passkeys <= 1) return 'This is your last passkey. You can still sign in with a code sent to your email.';
  return 'It will no longer sign you in. Your other passkeys still will.';
}

export const PASSKEY_CANCELLED = 'Passkey cancelled. Try again when you are ready, or use a code instead.';
export const PASSKEY_UNSUPPORTED = 'This browser or device cannot make passkeys. Sign in with a code instead, or try another browser.';
export const PASSKEY_ALREADY = 'This device already has a passkey for your account. It is in the list.';

/**
 * A passkey ceremony's failure in one plain sentence (D-192). The browser's
 * own errors come through Better Auth's client as SimpleWebAuthn's codes,
 * or as a bare message: cancelling the prompt in Chrome is "not allowed",
 * an old browser "not supported". Null when it is the server's to explain.
 */
export function passkeyProblem(code: string, message: string): { readonly code: string; readonly message: string } | null {
  if (code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' || code === 'PREVIOUSLY_REGISTERED') return { code: 'ALREADY_REGISTERED', message: PASSKEY_ALREADY };
  if (/not supported|unsupported|ERROR_INVALID_RP_ID|WebAuthn is not/i.test(`${code} ${message}`) && code !== 'ERROR_CEREMONY_ABORTED') {
    return { code: 'UNSUPPORTED', message: PASSKEY_UNSUPPORTED };
  }
  if (code === 'AUTH_CANCELLED' || code === 'ERROR_CEREMONY_ABORTED' || /cancel|not allowed|timed out|aborted/i.test(message)) {
    return { code: 'CANCELLED', message: PASSKEY_CANCELLED };
  }
  return null;
}

/** A plain name for the kind of device, from the browser's user agent, or "Passkey" when it cannot tell. */
export function deviceLabel(userAgent: string): string {
  if (/iPhone/.test(userAgent)) return 'iPhone';
  if (/iPad/.test(userAgent)) return 'iPad';
  if (/Android/.test(userAgent)) return /Mobile/.test(userAgent) ? 'Android phone' : 'Android tablet';
  if (/CrOS/.test(userAgent)) return 'Chromebook';
  if (/Macintosh|Mac OS X/.test(userAgent)) return 'Mac';
  if (/Windows/.test(userAgent)) return 'Windows PC';
  if (/Linux/.test(userAgent)) return 'Linux computer';
  return 'Passkey';
}

/**
 * The default name for a passkey added from the menu: the device and the
 * day, "iPhone, 10 Dec 2026", so two added on one day can be told apart.
 * It can be renamed in the list.
 */
export function newPasskeyName(now: number = Date.now(), userAgent: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  return `${deviceLabel(userAgent)}, ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(now)}`;
}
