import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ASK_AGAIN_MS, keepStorage, type KeepStorageEnv } from './keepStorage';

/*
 * The storage request (D-095, D-214): asked in the person's next press or
 * key after a save, at most once a day when refused, and never an error.
 */

type Listener = (event: Event) => void;

function world(options: { persisted?: boolean; grant?: boolean; askedAt?: number | null; throws?: boolean } = {}) {
  const listeners = new Map<string, Set<Listener>>();
  let now = 1_000_000;
  let askedAt = options.askedAt ?? null;
  const persist = vi.fn(() => {
    if (options.throws === true) throw new Error('Not here.');
    return Promise.resolve(options.grant ?? false);
  });
  const env: KeepStorageEnv = {
    storage: { persist, persisted: () => Promise.resolve(options.persisted ?? false) },
    target: {
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject | null) => {
        const set = listeners.get(type) ?? new Set<Listener>();
        set.add(listener as Listener);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject | null) => { listeners.get(type)?.delete(listener as Listener); },
    },
    now: () => now,
    readAskedAt: () => Promise.resolve(askedAt),
    writeAskedAt: (at) => { askedAt = at; return Promise.resolve(); },
  };
  const press = (type = 'pointerdown'): void => { for (const listener of [...(listeners.get(type) ?? [])]) listener(new Event(type)); };
  const listening = (): number => [...listeners.values()].reduce((n, set) => n + set.size, 0);
  return { env, persist, press, listening, later: (ms: number) => { now += ms; }, askedAt: () => askedAt };
}

const settle = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('asking the browser to keep storage (D-214)', () => {
  it('asks inside the next press after a save, not before, and only once', async () => {
    const w = world({ grant: true });
    const keep = keepStorage(w.env);
    keep.afterSave();
    await settle();
    expect(w.persist).not.toHaveBeenCalled();
    w.press();
    // Called in the gesture itself, before any await.
    expect(w.persist).toHaveBeenCalledTimes(1);
    expect(w.listening()).toBe(0);
    await settle();
    expect(w.askedAt()).toBe(1_000_000);
    keep.afterSave();
    w.later(2 * ASK_AGAIN_MS);
    keep.afterSave();
    await settle();
    w.press('keydown');
    expect(w.persist).toHaveBeenCalledTimes(1);
  });

  it('does not ask when the storage is kept already', async () => {
    const w = world({ persisted: true });
    keepStorage(w.env).afterSave();
    await settle();
    w.press();
    expect(w.persist).not.toHaveBeenCalled();
  });

  it('asks again at most once a day after a refusal, also across visits', async () => {
    const w = world({ grant: false });
    const keep = keepStorage(w.env);
    keep.afterSave();
    await settle();
    w.press('keydown');
    await settle();
    expect(w.persist).toHaveBeenCalledTimes(1);
    w.later(ASK_AGAIN_MS - 1);
    keep.afterSave();
    await settle();
    w.press();
    expect(w.persist).toHaveBeenCalledTimes(1);
    w.later(1);
    keep.afterSave();
    await settle();
    w.press();
    expect(w.persist).toHaveBeenCalledTimes(2);
    // A new visit an hour after a refusal does not ask.
    const next = world({ askedAt: 1_000_000 - 3_600_000 });
    keepStorage(next.env).afterSave();
    await settle();
    next.press();
    expect(next.persist).not.toHaveBeenCalled();
  });

  it('never throws, whatever the browser does', async () => {
    const w = world({ throws: true });
    const keep = keepStorage(w.env);
    keep.afterSave();
    await settle();
    expect(() => { w.press(); }).not.toThrow();
    const none = keepStorage({ ...world().env, storage: null });
    expect(() => { none.afterSave(); }).not.toThrow();
  });
});
