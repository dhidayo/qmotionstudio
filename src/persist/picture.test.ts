import { describe, expect, it, vi } from 'vitest';
import type { Project } from '@/document/types';
import { sceneLengthMs } from '@/document/select/timeline';
import { starterProject } from '@/state/starter';
import { WORKSPACE_IDS } from '@/templates/workspaces';
import { MEDIA_WAIT_MS, PICTURE_EVERY_MS, mediaArrived, pictureFrame, pictureScheduler, pictureSize, shownMedia, type PictureDeps } from './picture';

/* The design's picture for the list of designs (D-214): what is drawn, and how often. */

const project = (id: string, change: Partial<Project> = {}): Project => ({
  schemaVersion: 1, id, name: id, mode: 'showcase', aspect: '1:1',
  scenes: [{ id: 's1', templateId: '__none', durationMs: 4000, speed: 1, inputs: {}, transitionIn: null }] as unknown as Project['scenes'],
  overlays: [], audio: [], brand: {} as Project['brand'], createdAt: 1, updatedAt: 1, ...change,
});

function harness() {
  let now = 0;
  const timers: { at: number; run: () => void; live: boolean }[] = [];
  const drawn: string[] = [];
  const kept: string[] = [];
  const deps: PictureDeps = {
    draw: (p) => { drawn.push(p.name); return Promise.resolve({ type: 'image/webp', bytes: new ArrayBuffer(1), at: now }); },
    keep: (id) => { kept.push(id); return Promise.resolve(true); },
    clock: () => now,
    later: (run, ms) => { const timer = { at: now + ms, run, live: true }; timers.push(timer); return () => { timer.live = false; }; },
  };
  const advance = async (ms: number): Promise<void> => {
    now += ms;
    for (const timer of timers.filter((t) => t.live && t.at <= now)) { timer.live = false; timer.run(); }
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };
  return { scheduler: pictureScheduler(deps), drawn, kept, advance };
}

describe('drawing design pictures (D-214)', () => {
  it('draws after the first save, then at most once every 30 seconds while editing', async () => {
    const h = harness();
    h.scheduler.saved(project('a', { name: 'v1' }));
    await h.advance(0);
    expect(h.drawn).toEqual(['v1']);
    expect(h.kept).toEqual(['a']);
    h.scheduler.saved(project('a', { name: 'v2' }));
    await h.advance(1_000);
    h.scheduler.saved(project('a', { name: 'v3' }));
    await h.advance(10_000);
    expect(h.drawn).toEqual(['v1']);
    await h.advance(PICTURE_EVERY_MS);
    // Only the newest saved state is drawn.
    expect(h.drawn).toEqual(['v1', 'v3']);
  });

  it('draws what is waiting at once when the page is hidden or closed', async () => {
    const h = harness();
    h.scheduler.saved(project('a', { name: 'v1' }));
    await h.advance(0);
    h.scheduler.saved(project('a', { name: 'v2' }));
    h.scheduler.now();
    await h.advance(0);
    expect(h.drawn).toEqual(['v1', 'v2']);
    // The same document is not drawn twice.
    const same = project('a', { name: 'v3' });
    h.scheduler.saved(same);
    await h.advance(PICTURE_EVERY_MS);
    h.scheduler.saved(same);
    h.scheduler.now();
    await h.advance(PICTURE_EVERY_MS);
    expect(h.drawn).toEqual(['v1', 'v2', 'v3']);
  });

  it('draws the design left behind before waiting for the next one', async () => {
    const h = harness();
    h.scheduler.saved(project('a', { name: 'a1' }));
    await h.advance(0);
    h.scheduler.saved(project('a', { name: 'a2' }));
    h.scheduler.saved(project('b', { name: 'b1' }));
    await h.advance(0);
    expect(h.drawn).toEqual(['a1', 'a2']);
    await h.advance(PICTURE_EVERY_MS);
    expect(h.drawn).toEqual(['a1', 'a2', 'b1']);
  });

  it('is 320 pixels wide in the design’s shape, and a video is drawn a little into its first scene', () => {
    expect(pictureSize('1:1')).toEqual({ w: 320, h: 320 });
    expect(pictureSize('9:16')).toEqual({ w: 320, h: 569 });
    expect(pictureSize('16:9')).toEqual({ w: 320, h: 180 });
    const starter = starterProject(WORKSPACE_IDS[0]);
    const video = { ...starter, mode: 'motionAd' as const };
    const first = video.scenes[0];
    const at = pictureFrame(video)?.atMs ?? -1;
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(first === undefined ? 0 : sceneLengthMs(first));
    // An image is drawn where it rests.
    expect(pictureFrame(starter)?.project).toBe(starter);
    expect(pictureFrame(project('e', { mode: 'motionAd', scenes: [] }))).toBeNull();
  });

  it('waits for the photos it shows, not its sound, kept photos or empty spots', () => {
    const withMedia = project('m', {
      scenes: [{ id: 's1', templateId: '__none', durationMs: 4000, speed: 1, transitionIn: null, inputs: {
        photos: [{ mediaId: 'sample:cafe' }, { mediaId: '__empty_1' }], logo: { mediaId: 'logo:1' }, look: { backgroundMediaId: 'bg:1' },
      } }] as unknown as Project['scenes'],
      overlays: [{ content: { kind: 'photo', mediaId: 'upload:2' } }, { content: { kind: 'text' } }] as unknown as Project['overlays'],
      audio: [{ mediaId: 'sound:1' }] as unknown as Project['audio'],
      brand: { logo: { mediaId: 'brand:1' } } as unknown as Project['brand'],
      photoLibrary: ['upload:kept'],
    });
    expect([...shownMedia(withMedia)].sort()).toEqual(['bg:1', 'brand:1', 'logo:1', 'sample:cafe', 'upload:2']);
  });

  it('draws once the photos have arrived, or after a while without them', async () => {
    vi.useFakeTimers();
    try {
      const withPhoto = project('p', {
        scenes: [{ id: 's1', templateId: '__none', durationMs: 4000, speed: 1, transitionIn: null, inputs: { photos: [{ mediaId: 'sample:cafe' }], logo: { mediaId: null }, look: {} } }] as unknown as Project['scenes'],
      });
      const held = new Set<string>();
      const listeners = new Set<() => void>();
      const store = {
        has: (id: string) => held.has(id),
        subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      };
      let arrived = false;
      void mediaArrived(withPhoto, store).then(() => { arrived = true; });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(arrived).toBe(false);
      held.add('sample:cafe');
      for (const listener of listeners) listener();
      await vi.advanceTimersByTimeAsync(0);
      expect(arrived).toBe(true);
      expect(listeners.size).toBe(0);
      // A photo that never comes holds the picture back for a while, not for ever.
      let gaveUp = false;
      void mediaArrived(project('q', { scenes: [{ id: 's1', templateId: '__none', durationMs: 4000, speed: 1, transitionIn: null, inputs: { photos: [{ mediaId: 'upload:gone' }], logo: { mediaId: null }, look: {} } }] as unknown as Project['scenes'] }), store).then(() => { gaveUp = true; });
      await vi.advanceTimersByTimeAsync(MEDIA_WAIT_MS);
      expect(gaveUp).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
