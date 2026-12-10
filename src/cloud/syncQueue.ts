/**
 * Cloud save's queue (D-195): which projects still have to reach the
 * account, one at a time, debounced, and kept through being offline.
 *
 * Local-first: the device's own autosave (§13) has always written first, so
 * nothing here can lose work. The queue only decides when to send it on.
 *
 * - A request waits for a pause in editing (`debounceMs`) and then runs;
 *   requests for the same project while it waits or runs become one more run.
 * - Offline, the project stays queued and the state says so; `online()`
 *   (the browser's online event) sends it then.
 * - Anything else that fails is tried again later, a few times, further apart.
 * - Storage full stops trying until the next edit asks again.
 *
 * Pure: the work and the clock are handed in, so it is tested without a
 * browser (`syncQueue.test.ts`).
 */

export type CloudSyncState = 'idle' | 'saving' | 'saved' | 'offline' | 'full' | 'failed';

/** What one run of the work came to. A conflict is saved too: both sides are kept. */
export type SyncOutcome = 'saved' | 'conflict' | 'offline' | 'full' | 'failed' | 'signed-out';

/** A browser's timer id, or Node's timer object in tests. */
type Timer = object | number;

export type QueueDeps = {
  readonly run: (projectId: string) => Promise<SyncOutcome>;
  readonly onState: (state: CloudSyncState) => void;
  readonly debounceMs?: number;
  readonly retryMs?: number;
  readonly maxRetries?: number;
  readonly timers?: { readonly set: (run: () => void, ms: number) => Timer; readonly clear: (timer: Timer) => void };
};

export type SyncQueue = {
  /** A project changed: send it after the pause. */
  request(projectId: string): void;
  /** Send whatever is waiting now (the page is going away, or a window needs it sent). */
  flush(): Promise<void>;
  /** The connection is back. */
  online(): void;
  /** Projects not yet in the account. */
  pending(): readonly string[];
  state(): CloudSyncState;
  /** Signed out: forget everything waiting. */
  reset(): void;
};

export function createSyncQueue(deps: QueueDeps): SyncQueue {
  const debounceMs = deps.debounceMs ?? 2000;
  const retryMs = deps.retryMs ?? 5000;
  const maxRetries = deps.maxRetries ?? 5;
  const timers = deps.timers ?? {
    set: (run: () => void, ms: number): Timer => setTimeout(run, ms),
    clear: (timer: Timer) => { clearTimeout(timer as ReturnType<typeof setTimeout>); },
  };

  const waiting = new Set<string>();
  let current: CloudSyncState = 'idle';
  let timer: Timer | null = null;
  let running: Promise<void> | null = null;
  let retries = 0;
  /** Bumped by `reset`, so a run that was under way when the person signed out changes nothing after. */
  let generation = 0;

  const setState = (next: CloudSyncState): void => {
    if (next === current) return;
    current = next;
    deps.onState(next);
  };

  const schedule = (ms: number): void => {
    if (timer !== null) timers.clear(timer);
    timer = timers.set(() => { timer = null; void drain(); }, ms);
  };

  const drain = (): Promise<void> => {
    if (running !== null) return running;
    const mine = generation;
    running = (async () => {
      while (waiting.size > 0 && mine === generation) {
        const [id] = waiting;
        if (id === undefined) break;
        waiting.delete(id);
        setState('saving');
        let outcome: SyncOutcome;
        try {
          outcome = await deps.run(id);
        } catch {
          outcome = 'failed';
        }
        if (mine !== generation) return;
        if (outcome === 'saved' || outcome === 'conflict') {
          retries = 0;
          continue;
        }
        if (outcome === 'signed-out') {
          waiting.clear();
          setState('idle');
          return;
        }
        if (outcome === 'full') {
          setState('full');
          return;
        }
        // Offline or failed: it waits its turn again.
        waiting.add(id);
        if (outcome === 'offline') {
          setState('offline');
          return;
        }
        retries += 1;
        setState('failed');
        if (retries <= maxRetries) schedule(retryMs * 2 ** (retries - 1));
        return;
      }
      if (mine === generation && waiting.size === 0) setState('saved');
    })().finally(() => {
      // Requests that arrived while it ran were taken by the same loop.
      if (mine === generation) running = null;
    });
    return running;
  };

  return {
    request(projectId) {
      waiting.add(projectId);
      retries = 0;
      // Offline it stays offline until the connection is back; the edit is queued.
      if (current === 'offline') return;
      schedule(debounceMs);
    },
    async flush() {
      if (timer !== null) { timers.clear(timer); timer = null; }
      if (running !== null) await running;
      await drain();
    },
    online() {
      if (waiting.size === 0) return;
      retries = 0;
      setState('saving');
      schedule(0);
    },
    pending: () => [...waiting],
    state: () => current,
    reset() {
      generation += 1;
      waiting.clear();
      if (timer !== null) { timers.clear(timer); timer = null; }
      running = null;
      retries = 0;
      setState('idle');
    },
  };
}
