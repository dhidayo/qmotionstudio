import { nothingToLose, reloadIntoNewVersion } from '@/update/updates';

/**
 * Past a security check by reloading (D-209).
 *
 * Cloudflare Access on the test version lasts 24 hours, and Cloudflare's
 * browser check can step in on the live site. When either does, the app's
 * own calls to `/api/auth` are answered by the check rather than the account
 * service (./securityCheck.ts), and only a top-level page load passes it
 * again. The account session behind it is usually still good: after a reload
 * the person is signed in straight away.
 *
 * So the page reloads itself, once: at most one automatic reload in two
 * minutes, noted in `sessionStorage`. With nowhere to note it, a second
 * reload could not be told from a loop, so there is none. And never while
 * something would be lost: unsaved work, typing in a window, a focused text
 * field or the sign-in sheet open. Then a small notice asks the person to
 * reload when they are ready.
 *
 * The sign-in sheet reloads itself the same way when only an email address
 * has been typed, and keeps the address for the sheet to fill in again.
 */

export const SECURITY_RELOAD_KEY = 'ms.securityReloadAt';
export const SECURITY_RELOAD_WINDOW_MS = 2 * 60_000;

export const KEPT_EMAIL_KEY = 'ms.signInEmail';
/** A kept address older than this is not filled in: it belongs to an earlier visit. */
export const KEPT_EMAIL_MS = 10 * 60_000;

export const RELOAD_NOTICE = 'Your connection to the site needs refreshing. Reload the page to carry on.';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** This tab's storage, or null where the browser refuses it (some private windows, blocked site data). */
function tabStore(): Store | null {
  try {
    // Missing altogether outside a browser, whatever the types say.
    const store: unknown = Reflect.get(globalThis, 'sessionStorage');
    return typeof store === 'object' && store !== null ? store as Storage : null;
  } catch {
    return null;
  }
}

/**
 * Whether an automatic reload may happen now, and if so notes it. False
 * within two minutes of the last one, and false when it cannot be noted. A
 * clock moved backwards counts as long ago, not as a loop.
 */
export function claimSecurityReload(now: number = Date.now(), store: Store | null = tabStore()): boolean {
  if (store === null) return false;
  try {
    const raw = store.getItem(SECURITY_RELOAD_KEY);
    const last = raw === null ? Number.NaN : Number(raw);
    if (Number.isFinite(last) && now >= last && now - last < SECURITY_RELOAD_WINDOW_MS) return false;
    store.setItem(SECURITY_RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

/** Keeps the typed address across a reload. False when it cannot be kept. */
export function keepEmail(email: string, now: number = Date.now(), store: Store | null = tabStore()): boolean {
  if (store === null) return false;
  try {
    store.setItem(KEPT_EMAIL_KEY, JSON.stringify({ email, at: now }));
    return true;
  } catch {
    return false;
  }
}

/** The address kept before a reload in the last few minutes, or null. Leaves it in place: see `forgetKeptEmail`. */
export function keptEmail(now: number = Date.now(), store: Store | null = tabStore()): string | null {
  if (store === null) return null;
  try {
    const raw = store.getItem(KEPT_EMAIL_KEY);
    if (raw === null) return null;
    const kept = JSON.parse(raw) as { email?: unknown; at?: unknown } | null;
    if (kept === null || typeof kept.email !== 'string' || typeof kept.at !== 'number') return null;
    if (now < kept.at || now - kept.at > KEPT_EMAIL_MS) return null;
    const email = kept.email.trim();
    return email === '' || email.length > 320 ? null : email;
  } catch {
    return null;
  }
}

/** Once the sheet has filled the address in: it is used once. */
export function forgetKeptEmail(store: Store | null = tabStore()): void {
  try { store?.removeItem(KEPT_EMAIL_KEY); } catch { /* nothing kept */ }
}

/* ── The page ─────────────────────────────────────────────────────────── */

const TEXT_FIELD = 'textarea, select, [contenteditable=""], [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="file"]):not([type="hidden"]):not([type="color"])';

function hasTyping(field: Element): boolean {
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) return field.value.trim() !== '';
  if (field instanceof HTMLSelectElement) return false;
  return field.textContent.trim() !== '';
}

/**
 * Something on the page that a reload would lose, or interrupt: unsaved work
 * (the same facts a new version goes by), the sign-in sheet open, a text
 * field in use, or a window with typing in it.
 */
export function pageIsBusy(doc: Document = document): boolean {
  if (!nothingToLose()) return true;
  if (doc.querySelector('[data-sign-in-sheet]') !== null) return true;
  const active = doc.activeElement;
  if (active instanceof HTMLElement && active.matches(TEXT_FIELD)) return true;
  for (const open of doc.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
    for (const field of open.querySelectorAll(TEXT_FIELD)) if (hasTyping(field)) return true;
  }
  return false;
}

/** The notice, drawn without React like the site's update notice: the session check runs on every page. */
function showReloadNotice(): void {
  if (document.querySelector('[data-security-reload]') !== null) return;
  const box = document.createElement('div');
  box.setAttribute('role', 'status');
  box.dataset['securityReload'] = '';
  box.dataset['toast'] = '';
  box.className = 'toast-stay glass ui-toast pointer-events-auto fixed left-1/2 z-[60] flex w-max max-w-[min(560px,calc(100vw-32px))] items-center gap-2.5 rounded-lg py-1.5 pl-3.5 pr-1.5 text-[12.5px] font-medium';
  box.style.bottom = 'calc(env(safe-area-inset-bottom, 0px) + 16px)';
  const words = document.createElement('span');
  words.className = 'min-w-0 leading-snug';
  words.textContent = RELOAD_NOTICE;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ui-btn ui-btn--primary ui-btn--sm min-h-11 shrink-0 text-[12px]';
  button.textContent = 'Reload';
  // The studio writes the project first, as before any reload (D-205).
  button.addEventListener('click', () => { box.remove(); reloadIntoNewVersion(); });
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'ui-iconbtn size-11 shrink-0 rounded-full';
  dismiss.setAttribute('aria-label', 'Dismiss');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  const cross = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  cross.setAttribute('d', 'M6 6l12 12M18 6L6 18');
  svg.append(cross);
  dismiss.append(svg);
  dismiss.addEventListener('click', () => { box.remove(); });
  box.append(words, button, dismiss);
  document.body.append(box);
}

/** The account service answered again: the notice has nothing left to say. */
export function clearReloadNotice(): void {
  if (typeof document === 'undefined') return;
  document.querySelector('[data-security-reload]')?.remove();
}

/**
 * The session check met a security check: reload once if nothing would be
 * lost, otherwise ask. Says which.
 */
export function onSecurityCheck(): 'reloaded' | 'asked' {
  if (typeof document === 'undefined') return 'asked';
  if (!pageIsBusy() && claimSecurityReload()) {
    reloadIntoNewVersion();
    return 'reloaded';
  }
  showReloadNotice();
  return 'asked';
}

/**
 * The sign-in sheet met a security check with only an email address typed:
 * keeps the address and reloads, if the guard allows. Says whether it did.
 */
export function reloadKeepingEmail(email: string): boolean {
  if (!keepEmail(email.trim())) return false;
  if (!claimSecurityReload()) { forgetKeptEmail(); return false; }
  reloadIntoNewVersion();
  return true;
}
