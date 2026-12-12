/**
 * Offline support and new versions in the studio (D-112, D-171, D-205).
 *
 * The service worker precaches the whole app — several megabytes of code — and
 * registering it on page load started that download alongside the first visit
 * itself, so on a slow phone connection the editor and its own cache competed
 * for the same thin pipe. It waits now: until the editor has rendered and the
 * page has gone quiet, and not at all when the person has asked their browser
 * to save data (a worker already on the device is still kept up to date).
 *
 * New versions (D-205, src/update/): the worker takes over by itself, and the
 * studio reloads into the new version quietly only when the project is saved
 * and nothing is being typed, dragged or exported, or open over the editor.
 * Otherwise it keeps D-171's notice, "A new version is ready", with Reload,
 * which writes the project first; and tries again when the tab is put away.
 *
 * Production only, like the worker itself (see vite.config.ts).
 */

import { SCHEMA_VERSION } from '@/document/types';
import { writeProject } from '@/persist/db';
import { useEditor } from '@/state/store';
import { UPDATE_READY } from '@/ui/shell/failures';
import { keepUpToDate, setUpdateHooks } from '@/update/updates';
import type { StudioFacts } from '@/update/policy';

/** Long enough for the opening design and its photographs to have arrived. */
const SETTLE_MS = 4_000;

type NetworkInformation = { readonly saveData?: boolean };

/** The project last written to this device, to tell "saved" from "changed since" (the autosave waits 700ms). */
let savedProject: unknown = null;
let pointerDown = false;

function watchSaves(): void {
  const state = useEditor.getState();
  if (state.saveState === 'idle' || state.saveState === 'saved') savedProject = state.project;
  useEditor.subscribe((next, before) => {
    if (next.saveState === 'saved' && before.saveState !== 'saved') savedProject = next.project;
  });
  window.addEventListener('pointerdown', () => { pointerDown = true; }, true);
  const up = (): void => { pointerDown = false; };
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
}

/** Typing in a field, a press or drag under way, or a window, sheet or menu open over the editor. */
function editingNow(): boolean {
  const active = document.activeElement;
  const typing = active instanceof HTMLElement && (active.isContentEditable
    || active.matches('textarea, select, input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]):not([type="submit"])'));
  return typing || pointerDown || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null;
}

export function studioFacts(): StudioFacts {
  const state = useEditor.getState();
  const settled = state.saveState === 'idle' || state.saveState === 'saved';
  return {
    area: 'studio',
    projectSaved: settled && (state.saveState === 'idle' || state.project === savedProject),
    editing: editingNow(),
    exporting: state.exporting,
  };
}

/** Writes the project as it stands: every reload into a new version goes through here first. */
function saveProject(): Promise<void> {
  return writeProject({ schemaVersion: SCHEMA_VERSION, project: useEditor.getState().project });
}

export function registerOfflineSupport(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  watchSaves();
  setUpdateHooks({
    facts: studioFacts,
    notify: (reload) => {
      useEditor.getState().showToast(UPDATE_READY, { sticky: true, action: { label: 'Reload', run: reload } });
    },
    beforeReload: saveProject,
  });

  const connection = (navigator as Navigator & { connection?: NetworkInformation }).connection;
  const install = connection?.saveData !== true;

  const register = (): void => {
    keepUpToDate({ install })
      .then((registration) => {
        if (registration !== null) void navigator.serviceWorker.ready.then(keepWhatWasShown);
      })
      .catch((error: unknown) => {
        // §16: said, not swallowed. The app still works; it just will not open offline.
        console.warn('Offline support could not be set up.', error);
      });
  };

  const whenIdle = (): void => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(register, { timeout: SETTLE_MS });
    else register();
  };

  const start = (): void => { setTimeout(whenIdle, SETTLE_MS); };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}

/** The pictures the worker caches as they are shown (vite.config.ts `runtimeCaching`). */
const PICTURE = /^\/(thumbs|samples)\/[^/]+\.webp$/;

/**
 * The pictures this visit showed before the worker existed — the opening
 * design's sample photographs, any posters already looked at — asked for again
 * once it is in charge, so they are kept for offline too. Mostly answered from
 * the browser's own cache, so it costs next to nothing.
 */
async function keepWhatWasShown(): Promise<void> {
  if (!navigator.serviceWorker.controller) {
    await new Promise<void>((resolve) => {
      navigator.serviceWorker.addEventListener('controllerchange', () => { resolve(); }, { once: true });
    });
  }
  const shown = performance.getEntriesByType('resource')
    .map((entry) => entry.name)
    .filter((url) => PICTURE.test(new URL(url).pathname));
  await Promise.all([...new Set(shown)].map(async (url) => {
    try {
      await fetch(url);
    } catch (error: unknown) {
      console.warn(`Could not keep ${url} for offline use.`, error);
    }
  }));
}
