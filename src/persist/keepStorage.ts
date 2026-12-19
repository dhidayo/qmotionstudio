/**
 * Asking the browser to keep this site's storage (D-095, revised by D-214).
 *
 * Designs and photographs live on this device. Without this a browser short
 * of space may clear the site's data, and Safari clears that of sites not
 * visited for a week: every design gone without a word.
 *
 * Asked inside a user gesture: the next press or key after a save that
 * worked, so there is something worth keeping. Chrome decides silently but
 * weighs how the site is used; Firefox asks the person, and only answers a
 * request made while they are doing something, which a request after a
 * timer never was. Refused, it is asked again at most once a day (the time
 * is kept with `lastOpened`, in the meta database). Nothing here throws.
 *
 * Home reads `navigator.storage.persisted()` itself; nothing here is shown.
 */

export const ASK_AGAIN_MS = 24 * 60 * 60 * 1000;

export type KeepStorageEnv = {
  readonly storage: Pick<StorageManager, 'persist' | 'persisted'> | null;
  /** Where the press or key is listened for. */
  readonly target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  readonly now: () => number;
  readonly readAskedAt: () => Promise<number | null>;
  readonly writeAskedAt: (at: number) => Promise<void>;
};

export type KeepStorage = {
  /** After a save that worked: ask at the next press or key, if it is time to. */
  readonly afterSave: () => void;
};

const GESTURES = ['pointerdown', 'keydown'] as const;

export function keepStorage(env: KeepStorageEnv): KeepStorage {
  /** 'done': kept already, or nothing to ask in this browser. */
  let state: 'idle' | 'checking' | 'armed' | 'done' = 'idle';
  /** Not before this time again in this page, once asked or found too soon. */
  let notBefore = 0;

  const ask = (): void => {
    disarm();
    state = 'idle';
    const at = env.now();
    notBefore = at + ASK_AGAIN_MS;
    let request: Promise<boolean>;
    try {
      // Called here, in the gesture's own handler, before any await.
      request = env.storage?.persist() ?? Promise.resolve(false);
    } catch (error: unknown) {
      console.warn('Could not ask the browser to keep storage.', error);
      return;
    }
    void request
      .then((granted) => {
        if (granted) state = 'done';
        else console.info('Storage may be cleared by the browser under pressure; asked again tomorrow.');
      })
      .catch((error: unknown) => { console.warn('Could not ask the browser to keep storage.', error); });
    void env.writeAskedAt(at).catch(() => undefined);
  };

  const disarm = (): void => {
    for (const type of GESTURES) env.target?.removeEventListener(type, ask, true);
  };

  const afterSave = (): void => {
    if (state !== 'idle' || env.storage === null || env.target === null || env.now() < notBefore) return;
    state = 'checking';
    void (async () => {
      try {
        if (await env.storage?.persisted()) { state = 'done'; return; }
        const last = await env.readAskedAt().catch(() => null);
        if (last !== null && env.now() - last < ASK_AGAIN_MS) {
          notBefore = last + ASK_AGAIN_MS;
          state = 'idle';
          return;
        }
        state = 'armed';
        for (const type of GESTURES) env.target?.addEventListener(type, ask, true);
      } catch (error: unknown) {
        console.warn('Could not ask the browser to keep storage.', error);
        state = 'idle';
        notBefore = env.now() + ASK_AGAIN_MS;
      }
    })();
  };

  return { afterSave };
}
