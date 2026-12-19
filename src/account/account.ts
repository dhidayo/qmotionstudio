import { useSyncExternalStore } from 'react';
import { effectivePlan, parsePlan, tierForPlan, type Plan, type Tier } from '@/entitlements/plan';
import { planWithTrial } from '@/plans/trial';
import { getTrialStatus, refreshTrialStatus, setTrialStatus } from '@/plans/trialNotice';
import { avatarSource } from './profileRules';
import { SECURITY_CHECK, answerProblem, thrownProblem } from './securityCheck';
import { clearReloadNotice, onSecurityCheck } from './securityReload';

/**
 * The signed-in account, as the app knows it (D-187).
 *
 * Real accounts replace "signed in on this device" (D-175). The server holds
 * the session in an httpOnly cookie the page cannot read, so the app asks it
 * (`/api/auth/get-session`) once as it opens, and again after anything that
 * signs in or out. Signed out is the normal state, not an error: the studio
 * opens and works without an account (D-177), and offline it simply stays as
 * it was last known, with nothing stopped.
 *
 * One small mark is kept in this browser, `ms.account`: only that this
 * browser was signed in when last asked, so `public/route-boot.js` can send a
 * visit to `/` straight on to the studio before any code has loaded. It says
 * nothing about who, and grants nothing: the server's answer is the truth,
 * and replaces it as soon as it comes.
 */

export type Account = {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  /** The picture to show (D-204): one uploaded here; null for the default avatar of initials. */
  readonly image: string | null;
  readonly plan: Plan;
  /** ISO date the plan ends, if it does. */
  readonly planEndsAt: string | null;
  /** A team plan's size (D-189), or null. */
  readonly planSeats: number | null;
  readonly role: 'admin' | 'user';
};

export type AccountState =
  /** Not asked yet, or the answer is on its way. */
  | { readonly status: 'checking'; readonly account: null }
  | { readonly status: 'signed-out'; readonly account: null }
  | { readonly status: 'signed-in'; readonly account: Account };

/** The mark `route-boot.js` reads; its value is never more than "1". */
export const SIGNED_IN_MARK = 'ms.account';

/**
 * Development only: an account to be signed in as without a server, for the
 * browser tests that run against Vite alone (tests/support/storage.ts). Not
 * in a production build: `import.meta.env.DEV` is false there, and the code
 * reading it is removed.
 */
export const DEV_ACCOUNT_KEY = 'ms.devAccount';

export const SESSION_URL = '/api/auth/get-session';

let state: AccountState = { status: 'checking', account: null };
const listeners = new Set<() => void>();

/**
 * `known` is false when the server could not be asked (offline, or no
 * service): the person is treated as signed out for now, but the mark that
 * takes `/` straight to the studio stays, so an offline visit still opens it.
 */
function set(next: AccountState, known = true): void {
  state = next;
  if (known) {
    try {
      if (next.status === 'signed-in') localStorage.setItem(SIGNED_IN_MARK, '1');
      else if (next.status === 'signed-out') localStorage.removeItem(SIGNED_IN_MARK);
    } catch {
      // Storage refused (a private window): only the shortcut past the landing page is lost.
    }
  }
  for (const listener of listeners) listener();
  // The trial (D-188, D-189): asked of the server once someone is signed in, forgotten on signing out.
  if (known && next.status === 'signed-in' && !isDevAccount()) void refreshTrialStatus();
  else if (next.status === 'signed-out') setTrialStatus(null);
}

export function getAccountState(): AccountState {
  return state;
}

export function subscribeAccount(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useAccount(): AccountState {
  return useSyncExternalStore(subscribeAccount, getAccountState, getAccountState);
}

export function isSignedIn(): boolean {
  return state.status === 'signed-in';
}

/**
 * Whether this browser was signed in when last asked (the mark above): while
 * the server's answer is on its way, the site's header shows a place for the
 * profile rather than Sign in, so a signed-in person never sees Sign in flash
 * (D-204).
 */
export function wasSignedIn(): boolean {
  try {
    return localStorage.getItem(SIGNED_IN_MARK) !== null;
  } catch {
    return false;
  }
}

/** The account as just changed on the profile page (D-204), without asking the server again. */
export function updateAccount(change: Partial<Pick<Account, 'name' | 'image'>>): void {
  if (state.status !== 'signed-in') return;
  set({ status: 'signed-in', account: { ...state.account, ...change } }, false);
}

/**
 * The plan in force now (D-189): the account's own plan after its end date,
 * or Pro while a 7-day trial runs on a Free account (D-188's `planWithTrial`).
 * Free signed out.
 */
export function accountPlan(now: number = Date.now()): Plan {
  if (state.status !== 'signed-in') return 'free';
  const paid = effectivePlan(state.account.plan, state.account.planEndsAt, now);
  const trial = getTrialStatus();
  const running = trial !== null && trial.state !== 'none' ? { startedAt: trial.startedAt, endsAt: trial.endsAt } : null;
  return planWithTrial(paid, running, now);
}

/** Whether the plan in force is a trial's Pro, not a paid plan. */
export function onTrial(now: number = Date.now()): boolean {
  return state.status === 'signed-in' && effectivePlan(state.account.plan, state.account.planEndsAt, now) === 'free' && accountPlan(now) === 'pro';
}

/** The tier the plan in force gives now; Free signed out. */
export function accountTier(now: number = Date.now()): Tier {
  return tierForPlan(accountPlan(now));
}

/** The server's user, as far as the app needs it. Anything missing or odd reads as the safe answer. */
export function toAccount(user: unknown): Account | null {
  if (typeof user !== 'object' || user === null) return null;
  const u = user as Record<string, unknown>;
  if (typeof u['id'] !== 'string' || typeof u['email'] !== 'string') return null;
  const ends = u['planEndsAt'];
  const seats = u['planSeats'];
  return {
    id: u['id'],
    email: u['email'],
    name: typeof u['name'] === 'string' ? u['name'] : '',
    image: avatarSource(u['image']),
    plan: parsePlan(u['plan']),
    planEndsAt: typeof ends === 'string' ? ends : null,
    planSeats: typeof seats === 'number' && Number.isInteger(seats) && seats > 0 ? seats : null,
    role: u['role'] === 'admin' ? 'admin' : 'user',
  };
}

function devAccount(): Account | null {
  if (!import.meta.env.DEV) return null;
  try {
    const raw = localStorage.getItem(DEV_ACCOUNT_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return toAccount({ id: 'dev', name: '', ...parsed });
  } catch {
    return null;
  }
}

let asking: Promise<AccountState> | null = null;

/**
 * What the session check heard (D-209): the account service's own answer
 * (someone, or nobody, signed in); a security check in front of it
 * (./securityCheck.ts), which says nothing about the session; or no answer
 * at all (offline, or no service in development).
 */
export type SessionAnswer =
  | { readonly kind: 'answer'; readonly account: Account | null }
  | { readonly kind: 'security-check' }
  | { readonly kind: 'unavailable' };

export async function askSession(): Promise<SessionAnswer> {
  if (!navigator.onLine) return { kind: 'unavailable' };
  let response: Response;
  try {
    response = await fetch(SESSION_URL, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  } catch {
    return thrownProblem(navigator.onLine).code === SECURITY_CHECK ? { kind: 'security-check' } : { kind: 'unavailable' };
  }
  const problem = answerProblem({
    ok: response.ok,
    status: response.status,
    contentType: response.headers.get('Content-Type') ?? '',
    redirected: response.redirected,
    url: response.url,
  }, location.origin, import.meta.env.DEV);
  if (problem !== null) return problem.code === SECURITY_CHECK ? { kind: 'security-check' } : { kind: 'unavailable' };
  if (!response.ok) return { kind: 'unavailable' };
  try {
    const body = await response.json() as { user?: unknown } | null;
    return { kind: 'answer', account: toAccount(body?.user) };
  } catch {
    return { kind: 'unavailable' };
  }
}

/**
 * Asks the server who is signed in. Offline, or with no server (plain
 * `npm run dev`), the answer is kept as it was; on a first ask, signed out.
 *
 * Met by a security check (D-209), nothing is known: the state stays as it
 * was, still "checking" on a first ask, never signed out on the check's
 * word. The page reloads itself past the check, or asks to be reloaded
 * (./securityReload.ts).
 */
export function refreshAccount(): Promise<AccountState> {
  const dev = devAccount();
  if (dev !== null) {
    set({ status: 'signed-in', account: dev });
    return Promise.resolve(state);
  }
  asking ??= askSession()
    .then((heard) => {
      if (heard.kind === 'answer') {
        clearReloadNotice();
        set(heard.account === null ? { status: 'signed-out', account: null } : { status: 'signed-in', account: heard.account });
      } else if (heard.kind === 'security-check') {
        onSecurityCheck();
      } else if (state.status === 'checking') {
        set({ status: 'signed-out', account: null }, false);
      }
      return state;
    })
    .catch(() => {
      if (state.status === 'checking') set({ status: 'signed-out', account: null }, false);
      return state;
    })
    .finally(() => { asking = null; });
  return asking;
}

/** After signing out, deleting the account or a session the server no longer knows. */
export function forgetAccount(): void {
  if (import.meta.env.DEV) {
    try { localStorage.removeItem(DEV_ACCOUNT_KEY); } catch { /* nothing stored */ }
  }
  set({ status: 'signed-out', account: null });
}

/** Whether this is the development stand-in, which has no server session to end. */
export function isDevAccount(): boolean {
  return import.meta.env.DEV && devAccount() !== null;
}

let started = false;

/** Once, as either page opens (src/main.tsx). */
export function startAccount(): void {
  if (started) return;
  started = true;
  void refreshAccount();
  // Back online, or back to the tab: the session may have changed elsewhere (signed out everywhere).
  window.addEventListener('online', () => { void refreshAccount(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.status === 'signed-in') void refreshAccount();
  });
}
