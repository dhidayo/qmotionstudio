import { BRAND } from '@/brand';
import { UPDATE_CHECK_MS, decideOnUpdate, mayReloadForMissingFile, type UpdateFacts } from './policy';

/**
 * New versions reach every open page by themselves (D-205); the decisions
 * are in ./policy.ts.
 *
 * - The service worker (vite.config.ts) skips waiting and claims the open
 *   pages, so a new version takes over as soon as it is installed. That is
 *   in the worker's own code, so it also happens on a device whose page is
 *   still running a version from before this decision, which never asks it
 *   to.
 * - Each page asks for a new version when it opens, when its tab is shown
 *   again, when it comes back online, and every 30 minutes while it is open.
 * - When a new version has taken over, the page reloads into it or says it
 *   is ready, as the policy decides (`setUpdateHooks` gives the studio its
 *   own facts and its own notice).
 * - A code file that has gone, because an update removed it, reloads the
 *   page once to fetch the new one.
 *
 * Plain DOM, no React and no store: the site's pages load this with their
 * first script.
 */

const WORKER_URL = '/sw.js';
const MISSING_FILE_KEY = 'ms.missingFileReloadAt';

/** What the area of the page brings to an update: its facts, its notice, and what to do before a reload. */
export type UpdateHooks = {
  readonly facts: () => UpdateFacts;
  /** Says a new version is ready, with a Reload that calls `reload`. */
  readonly notify: (reload: () => void) => void;
  /** Before any reload: the studio writes the project to this device. */
  readonly beforeReload: () => Promise<void>;
};

let hooks: UpdateHooks = {
  facts: () => ({ area: 'site', unsavedTyping: hasUnsavedTyping() }),
  notify: showSiteNotice,
  beforeReload: () => Promise.resolve(),
};

/** The studio's facts and notice in place of the site's. */
export function setUpdateHooks(next: UpdateHooks): void {
  hooks = next;
}

/**
 * Whether the page could reload now without losing anything, by the same
 * facts a new version goes by: in the studio, a saved project and nothing
 * being typed, dragged, exported or open over the editor; on the site's
 * pages, no unsent typing. Also asked before a reload past a security check
 * (D-209, src/account/securityReload.ts).
 */
export function nothingToLose(): boolean {
  return decideOnUpdate(hooks.facts()) === 'reload';
}

let reloading = false;

/** Reloads into the version now in charge, after whatever must be kept is kept. */
export function reloadIntoNewVersion(): void {
  if (reloading) return;
  reloading = true;
  void hooks.beforeReload()
    .catch((error: unknown) => { console.error('Could not save before updating.', error); })
    .finally(() => { location.reload(); });
}

/** A new version has taken over and this page still runs the old one. */
let pending = false;

function onTakenOver(): void {
  pending = true;
  if (decideOnUpdate(hooks.facts()) === 'reload') { reloadIntoNewVersion(); return; }
  hooks.notify(reloadIntoNewVersion);
}

/** Put away with a new version waiting: if it is safe now, reload, so the tab is up to date when it is next looked at. */
function retryWhenHidden(): void {
  if (!pending || reloading) return;
  if (decideOnUpdate(hooks.facts()) === 'reload') reloadIntoNewVersion();
}

let started = false;

/**
 * Keeps this page up to date. With `install`, the worker is set up if it is
 * not yet (the studio, once it is idle: D-112); without it, only a worker
 * that is already there is kept up to date, so a first visit to the site
 * downloads nothing for offline use.
 */
export async function keepUpToDate({ install }: { readonly install: boolean }): Promise<ServiceWorkerRegistration | null> {
  if (started || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  const workers = navigator.serviceWorker;
  // Taken before the wait, so two calls at once set up one set of checks.
  started = true;
  if (!install && (await workers.getRegistration('/')) === undefined) { started = false; return null; }

  // The first worker to take over a page that had none is not an update; every later one is.
  let controlled = workers.controller !== null;
  workers.addEventListener('controllerchange', () => {
    const update = controlled;
    controlled = true;
    if (update) onTakenOver();
  });

  // `updateViaCache: 'none'`: the worker and the scripts it imports are always asked of the server.
  const registration = await workers.register(WORKER_URL, { scope: '/', updateViaCache: 'none' });
  const check = (): void => {
    if (!navigator.onLine) return;
    registration.update().catch(() => undefined);
  };
  check();
  window.setInterval(check, UPDATE_CHECK_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
    else retryWhenHidden();
  });
  window.addEventListener('online', check);
  return registration;
}

/* ── A file that has gone ─────────────────────────────────────────────── */

function readLastReload(): number | null {
  try {
    const value = sessionStorage.getItem(MISSING_FILE_KEY);
    return value === null ? null : Number(value);
  } catch {
    return null;
  }
}

/**
 * A code file this page asked for is not there: after an update, the old
 * version's files are gone from the server and the worker's cache. Reloads
 * once to fetch the new version, and says whether it did. Not offline (the
 * page says so instead), and not twice within a minute (./policy.ts).
 */
export function reloadForMissingFile(): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  const now = Date.now();
  if (!mayReloadForMissingFile(readLastReload(), now)) return false;
  try {
    sessionStorage.setItem(MISSING_FILE_KEY, String(now));
  } catch {
    // With nowhere to note the reload, a second one could not be told from a loop: none.
    return false;
  }
  reloadIntoNewVersion();
  return true;
}

/**
 * Vite's own signal that a file a lazy part of the page needs could not be
 * fetched. Not prevented: the part's own error still shows, in case the
 * reload is refused as a loop.
 */
export function watchForMissingFiles(): void {
  window.addEventListener('vite:preloadError', () => { reloadForMissingFile(); });
}

/* ── The site's pages ─────────────────────────────────────────────────── */

const typed = new Set<HTMLInputElement | HTMLTextAreaElement | HTMLElement>();

function isTextField(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement | HTMLElement {
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) return !['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'file', 'hidden', 'color'].includes(target.type);
  return target instanceof HTMLElement && target.isContentEditable;
}

const valueOf = (field: HTMLElement): string =>
  field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.value : field.textContent;

/**
 * Typing that has not been sent: a field the person typed in, still on the
 * page and not empty, whose form has not been sent since. React keeps a
 * field's `defaultValue` the same as its value, so "changed" cannot be read
 * from the field itself; it is noted as it happens.
 */
export function hasUnsavedTyping(): boolean {
  for (const field of typed) {
    if (!field.isConnected || valueOf(field).trim() === '') typed.delete(field);
  }
  return typed.size > 0;
}

let tracking = false;

function trackTyping(): void {
  if (tracking) return;
  tracking = true;
  document.addEventListener('input', (event) => {
    if (event.isTrusted && isTextField(event.target)) typed.add(event.target);
  }, true);
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    for (const field of typed) if (form.contains(field)) typed.delete(field);
  }, true);
}

/** The site's own notice that a new version is ready: the studio's toast, drawn without React. */
function showSiteNotice(reload: () => void): void {
  if (document.querySelector('[data-update-ready]') !== null) return;
  const box = document.createElement('div');
  box.setAttribute('role', 'status');
  box.dataset['updateReady'] = '';
  box.dataset['toast'] = '';
  box.className = 'toast-stay glass ui-toast pointer-events-auto fixed left-1/2 z-[60] flex w-max max-w-[min(560px,calc(100vw-32px))] items-center gap-2.5 rounded-lg py-1.5 pl-3.5 pr-1.5 text-[12.5px] font-medium';
  box.style.bottom = 'calc(env(safe-area-inset-bottom, 0px) + 16px)';
  const words = document.createElement('span');
  words.className = 'min-w-0 leading-snug';
  words.textContent = `A new version of ${BRAND.name} is ready. Reload when you have sent what you are typing.`;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ui-btn ui-btn--primary ui-btn--sm min-h-11 shrink-0 text-[12px]';
  button.textContent = 'Reload';
  button.addEventListener('click', () => { box.remove(); reload(); });
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'ui-iconbtn size-11 shrink-0 rounded-full';
  dismiss.setAttribute('aria-label', 'Dismiss');
  // The drawn cross every window's close uses (D-178), not a typed one.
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

/**
 * The site's pages (home, pricing, the legal pages, the team console, the
 * profile, the admin console, ordering): typing is noted from the start, and
 * a worker already on this device is kept up to date.
 */
export function keepSiteUpToDate(): void {
  if (typeof document === 'undefined') return;
  trackTyping();
  void keepUpToDate({ install: false }).catch((error: unknown) => {
    console.warn('Could not check for a new version.', error);
  });
}
