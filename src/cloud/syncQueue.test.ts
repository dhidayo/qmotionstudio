import { describe, expect, it } from 'vitest';
import { createSyncQueue, type CloudSyncState, type SyncOutcome } from './syncQueue';

/** A clock the test moves by hand. */
function fakeTimers() {
  let now = 0;
  let next = 0;
  const due = new Map<number, { at: number; run: () => void }>();
  return {
    set: (run: () => void, ms: number) => { next += 1; due.set(next, { at: now + ms, run }); return next; },
    clear: (timer: unknown) => { due.delete(timer as number); },
    async advance(ms: number) {
      now += ms;
      for (;;) {
        const ready = [...due.entries()].filter(([, t]) => t.at <= now).sort((a, b) => a[1].at - b[1].at)[0];
        if (ready === undefined) break;
        due.delete(ready[0]);
        ready[1].run();
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      }
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    },
    count: () => due.size,
  };
}

function setup(outcomes: SyncOutcome[] = []) {
  const timers = fakeTimers();
  const runs: string[] = [];
  const states: CloudSyncState[] = [];
  const queue = createSyncQueue({
    run: (id) => { runs.push(id); return Promise.resolve(outcomes.shift() ?? 'saved'); },
    onState: (state) => { states.push(state); },
    debounceMs: 1000,
    retryMs: 100,
    maxRetries: 2,
    timers,
  });
  return { queue, timers, runs, states };
}

describe('the cloud sync queue (D-195)', () => {
  it('waits for a pause in editing and sends each project once', async () => {
    const { queue, timers, runs, states } = setup();
    queue.request('a');
    await timers.advance(500);
    queue.request('a');
    queue.request('b');
    await timers.advance(500);
    expect(runs).toEqual([]);
    await timers.advance(1000);
    expect(runs).toEqual(['a', 'b']);
    expect(states).toEqual(['saving', 'saved']);
    expect(queue.pending()).toEqual([]);
  });

  it('keeps a project through being offline and sends it when the connection is back', async () => {
    const { queue, timers, runs, states } = setup(['offline']);
    queue.request('a');
    await timers.advance(1000);
    expect(queue.state()).toBe('offline');
    expect(queue.pending()).toEqual(['a']);
    // Edits while offline are queued, not tried.
    queue.request('a');
    await timers.advance(5000);
    expect(runs).toEqual(['a']);
    queue.online();
    await timers.advance(0);
    expect(runs).toEqual(['a', 'a']);
    expect(states).toEqual(['saving', 'offline', 'saving', 'saved']);
  });

  it('tries a failure again, further apart, and then stops', async () => {
    const { queue, timers, runs } = setup(['failed', 'failed', 'failed', 'failed']);
    queue.request('a');
    await timers.advance(1000);
    expect(queue.state()).toBe('failed');
    await timers.advance(100);
    expect(runs).toHaveLength(2);
    await timers.advance(200);
    expect(runs).toHaveLength(3);
    await timers.advance(10_000);
    expect(runs).toHaveLength(3);
    expect(queue.pending()).toEqual(['a']);
    // The next edit tries afresh.
    queue.request('a');
    await timers.advance(1000);
    expect(runs).toHaveLength(4);
  });

  it('stops at full storage and counts a conflict as saved', async () => {
    const full = setup(['full']);
    full.queue.request('a');
    await full.timers.advance(1000);
    expect(full.queue.state()).toBe('full');
    expect(full.timers.count()).toBe(0);

    const conflict = setup(['conflict']);
    conflict.queue.request('a');
    await conflict.timers.advance(1000);
    expect(conflict.queue.state()).toBe('saved');
  });

  it('flushes at once, and forgets everything on signing out', async () => {
    const { queue, timers, runs } = setup();
    queue.request('a');
    await queue.flush();
    expect(runs).toEqual(['a']);
    queue.request('b');
    queue.reset();
    await timers.advance(5000);
    expect(runs).toEqual(['a']);
    expect(queue.state()).toBe('idle');
  });

  it('runs an edit made during a save after it', async () => {
    const timers = fakeTimers();
    const runs: string[] = [];
    let release: () => void = () => undefined;
    const queue = createSyncQueue({
      run: (id) => { runs.push(id); return runs.length === 1 ? new Promise((resolve) => { release = () => { resolve('saved'); }; }) : Promise.resolve('saved'); },
      onState: () => undefined,
      debounceMs: 1000,
      timers,
    });
    queue.request('a');
    await timers.advance(1000);
    queue.request('a');
    release();
    await timers.advance(1000);
    expect(runs).toEqual(['a', 'a']);
    expect(queue.state()).toBe('saved');
  });
});
