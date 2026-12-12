/**
 * How a new version reaches an open page (D-205): the decisions, kept pure so
 * they are tested on their own (policy.test.ts). src/update/updates.ts does
 * the asking and the reloading.
 *
 * The owner found phones and computers still showing a very old version: the
 * service worker kept serving it until someone pressed "Reload" on a notice
 * that most devices never showed. Now a new version takes over by itself
 * (the worker skips waiting and claims the open pages), and each page decides
 * what to do about the code it is already running:
 *
 * - outside the studio, it reloads into the new version at once, unless a
 *   form there has typing in it that has not been sent: then it says a new
 *   version is ready, with Reload;
 * - in the studio, it reloads quietly only when the project is saved and
 *   nothing is being typed, dragged, or exported, and nothing is open over
 *   the editor; otherwise it keeps the notice, and tries again when the tab
 *   is put away.
 */

/** How often an open page asks whether there is a new version: at least every 30 minutes. */
export const UPDATE_CHECK_MS = 30 * 60_000;

/** A page reloaded for a missing file does not reload for one again within this time. */
export const CHUNK_RELOAD_WINDOW_MS = 60_000;

/** Which part of the app the page is: the studio keeps work, the site's pages only show it. */
export type UpdateArea = 'studio' | 'site';

export type SiteFacts = {
  readonly area: 'site';
  /** A field on the page has typing in it that has not been sent. */
  readonly unsavedTyping: boolean;
};

export type StudioFacts = {
  readonly area: 'studio';
  /** The project on screen is the one last written to this device, and the last write did not fail. */
  readonly projectSaved: boolean;
  /** Something is being typed, dragged, or is open over the editor. */
  readonly editing: boolean;
  /** The export window is open, or an export is running. */
  readonly exporting: boolean;
};

export type UpdateFacts = SiteFacts | StudioFacts;

/** Reload into the new version now, or say it is ready and let the person choose. */
export type UpdateAction = 'reload' | 'notify';

/** The area an address belongs to: `/studio` and anything under it is the studio. */
export function areaOf(pathname: string): UpdateArea {
  return pathname === '/studio' || pathname.startsWith('/studio/') ? 'studio' : 'site';
}

/** What an open page does once a new version has taken over. */
export function decideOnUpdate(facts: UpdateFacts): UpdateAction {
  if (facts.area === 'site') return facts.unsavedTyping ? 'notify' : 'reload';
  return facts.projectSaved && !facts.editing && !facts.exporting ? 'reload' : 'notify';
}

/**
 * Whether a page whose code file has gone (an update removed it) may reload
 * to fetch the new one: once, and not again within a minute, so a file that
 * is missing for some other reason cannot start a loop of reloads.
 */
export function mayReloadForMissingFile(lastReloadAt: number | null, now: number): boolean {
  if (lastReloadAt === null || !Number.isFinite(lastReloadAt)) return true;
  // A clock moved backwards counts as long ago, not as a loop.
  return now - lastReloadAt >= CHUNK_RELOAD_WINDOW_MS || now < lastReloadAt;
}
