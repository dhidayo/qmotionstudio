import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLimits } from '@/entitlements';
import { emptyKit, type BrandKit } from './kit';
import {
  activeKit, canAddKit, deleteKit, mergeKits, newDesignKit, parseKitState, readKits, resetKitCache,
  saveKit, setActiveKit, setStartWithKit, subscribeKits,
} from './kitStore';

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  });
  resetKitCache();
});
afterEach(() => { vi.unstubAllGlobals(); });

const kit = (name: string, id: string): BrandKit => ({ ...emptyKit(name, 10), id });

describe('the kit store (D-196)', () => {
  it('starts empty, and with nothing for new designs', () => {
    expect(readKits()).toEqual({ kits: [], active: null, forNew: false });
    expect(newDesignKit()).toBeNull();
  });

  it('saves a kit, makes it the active one, and keeps it across a reload', () => {
    const saved = saveKit(kit('Acme', 'kit_a'), 1_000);
    expect(activeKit()?.id).toBe('kit_a');
    resetKitCache();
    expect(readKits().kits).toEqual([saved]);
    expect(JSON.parse(storage.get('ms.brand') ?? '{}')).toMatchObject({ version: 2, active: 'kit_a' });
  });

  it('always moves updatedAt forward, even when the clock does not', () => {
    const first = saveKit(kit('Acme', 'kit_a'), 1_000);
    const second = saveKit({ ...first, name: 'Acme Ltd' }, 500);
    expect(second.updatedAt).toBeGreaterThan(first.updatedAt);
    expect(readKits().kits).toHaveLength(1);
  });

  it('tells its listeners of every change', () => {
    const heard = vi.fn();
    const stop = subscribeKits(heard);
    saveKit(kit('Acme', 'kit_a'));
    setStartWithKit(true);
    stop();
    saveKit(kit('Other', 'kit_b'));
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('starts new designs with the active kit only when asked, and stops when it is deleted', () => {
    saveKit(kit('Acme', 'kit_a'));
    saveKit(kit('Other', 'kit_b'));
    expect(newDesignKit()).toBeNull();
    setStartWithKit(true);
    expect(newDesignKit()?.id).toBe('kit_b');
    setActiveKit('kit_a');
    expect(newDesignKit()?.id).toBe('kit_a');
    deleteKit('kit_a');
    expect(activeKit()?.id).toBe('kit_b');
    deleteKit('kit_b');
    expect(readKits()).toEqual({ kits: [], active: null, forNew: false });
  });

  it('merges kits from elsewhere: new ones added, newer copies win, older ones do not', () => {
    const mine = saveKit(kit('Acme', 'kit_a'), 2_000);
    mergeKits([
      { ...mine, name: 'Older', updatedAt: mine.updatedAt - 1 },
      kit('From the cloud', 'kit_c'),
    ]);
    expect(readKits().kits.map((k) => k.name)).toEqual(['Acme', 'From the cloud']);
    mergeKits([{ ...mine, name: 'Newer', updatedAt: mine.updatedAt + 1 }]);
    expect(readKits().kits[0]?.name).toBe('Newer');
  });

  it('reads the brand saved before kits existed (D-134) as the first kit', () => {
    const palette = { bg: '#101014', surface: '#1d1d26', ink: '#f4f4f6', inkMuted: '#a0a0ae', accent: '#7c6cf5' };
    const state = parseKitState(JSON.stringify({ look: { palette, background: 'gradient', vignette: 0.1 }, logo: null, savedAt: 42 }));
    expect(state.kits).toHaveLength(1);
    expect(state.kits[0]).toMatchObject({ name: 'My brand', createdAt: 42, logo: null });
    expect(state.active).toBe(state.kits[0]?.id);
  });

  it('leaves out whatever in storage is unreadable, never half-using it', () => {
    expect(parseKitState('not json').kits).toEqual([]);
    const good = kit('Acme', 'kit_a');
    const state = parseKitState(JSON.stringify({ version: 2, kits: [good, { ...good, id: 'kit_b', colours: ['red'] }, good], active: 'kit_zz', forNew: true }));
    expect(state.kits.map((k) => k.id)).toEqual(['kit_a']);
    expect(state.active).toBe('kit_a');
  });

  it('keeps one kit on Free and several on Pro (§12), and never takes kits away', () => {
    expect(getLimits('free', 'showcase').maxBrandKits).toBe(1);
    expect(getLimits('pro', 'showcase').maxBrandKits).toBeGreaterThan(1);
    expect(canAddKit(0, getLimits('free', 'showcase').maxBrandKits)).toBe(true);
    expect(canAddKit(1, getLimits('free', 'showcase').maxBrandKits)).toBe(false);
    expect(canAddKit(1, getLimits('pro', 'showcase').maxBrandKits)).toBe(true);
    // Kits kept on Pro are still read, used and edited after moving to Free.
    saveKit(kit('One', 'kit_a'));
    saveKit(kit('Two', 'kit_b'));
    resetKitCache();
    expect(readKits().kits).toHaveLength(2);
  });
});
