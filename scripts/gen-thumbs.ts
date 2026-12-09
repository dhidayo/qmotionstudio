import { chromium, type Page } from '@playwright/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { sceneVariant } from '../src/templates/catalog';
import { TEMPLATE_MANIFEST, type TemplateSummary } from '../src/templates/manifest';

/**
 * `npm run thumbs` (§7).
 *
 * Loads every template in headless Chromium against the real app and writes:
 *   - a poster frame,  public/thumbs/<id>.webp
 *   - a 2s looping preview, public/thumbs/<id>.webm
 *
 * Never hand-authored, never screenshotted manually (§7).
 *
 * ── Why WebM and not MP4 (D-007) ──────────────────────────────────────────
 * §7 asks for MP4. Two reasons it is deferred to M8: the encoder does not exist
 * until M4, and Playwright's bundled Chromium ships without proprietary codecs,
 * so H.264 encoding fails there regardless. VP9 in WebM encodes natively in
 * headless Chromium today. MP4 thumbnails become an optional M8 step using
 * `channel: 'chrome'` against a real Chrome install.
 *
 * The loop is captured with MediaRecorder. §16 prohibits captureStream as the
 * *primary export path*; a build-time thumbnail is not that, and using it here
 * avoids pulling the M4 encoder forward for a 2-second preview clip.
 *
 * ── Why this doubles as §7's "every declared aspect actually renders" ──────
 * Each template is rendered at every aspect it claims to support and the frame
 * is checked for content. A template that declares 16:9 and comes back empty
 * fails the run — which the static linter cannot detect, because it needs a
 * renderer to find out.
 */

const OUT_DIR = resolve(process.cwd(), 'public/thumbs');
const BASE_URL = process.env['THUMBS_URL'] ?? 'http://127.0.0.1:5173';

/** Thumbnails are shown small; 9:16 at 540 on the short edge is ample. */
const THUMB_SHORT_EDGE = 540;
const DEFAULT_POSTER_AT_MS = 3_200;
const LOOP_MS = 2_000;
/** The library card's still in each frame shape: small, since cards are. */
const ASPECT_POSTER_SHORT_EDGE = 360;
const POSTERS_ONLY = process.argv.includes('--posters');
const MISSING_ONLY = process.argv.includes('--missing');
const LOOP_FPS = 24;

/**
 * How the pictures are encoded (D-186). Posters and frame-shape stills are
 * WebP at 0.72, where they were 0.82 and 0.86: compared with a lossless
 * render at twice the size a card shows them, faces and the pale and dark
 * gradients are the same at 0.72, and the files about a third lighter. At
 * 0.66 cheeks begin to soften, for 6% less. The loop is VP9 at 550 kbps,
 * from 900: the same frames at twice their size, rooftops and faces alike,
 * and 450 kbps began to smooth fine detail.
 */
const STILL_QUALITY = 0.72;
const POSTER_QUALITY = 0.72;
const LOOP_BITRATE = 550_000;
/** At most this many takes of a loop, keeping the one with the most frames. */
const LOOP_TAKES = 4;

/**
 * `--shard=2/3`: only every third design, starting with the second, so a
 * full run can be split across processes against one dev server. Each loop
 * records in real time, so more than two or three at once can drop frames.
 */
const SHARD = /^--shard=(\d+)\/(\d+)$/.exec(process.argv.find((arg) => arg.startsWith('--shard=')) ?? '');

/**
 * Page-side helpers, injected as source.
 *
 * tsx compiles this file with esbuild, which has `keepNames` on and rewrites
 * functions to call a `__name()` helper. Playwright serialises a function
 * passed to page.evaluate and runs it in the browser, where that helper does
 * not exist — so anything non-trivial fails with "__name is not defined".
 * Injecting the source sidesteps the transform. Same reasoning as
 * gen-samples.ts.
 */
const PAGE_HELPERS = `
window.__thumb = {
  // Fraction of sampled pixels that differ from the frame's corner colour.
  coverage: function () {
    const canvas = document.querySelector('canvas');
    if (!canvas) return 0;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 0;

    const width = canvas.width, height = canvas.height;
    const data = ctx.getImageData(0, 0, width, height).data;
    const px = function (x, y) {
      const i = (y * width + x) * 4;
      return [data[i], data[i + 1], data[i + 2]];
    };

    const base = px(2, 2);
    let differing = 0, sampled = 0;
    const step = Math.max(1, Math.floor(Math.min(width, height) / 64));

    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const c = px(x, y);
        if (Math.abs(c[0] - base[0]) + Math.abs(c[1] - base[1]) + Math.abs(c[2] - base[2]) > 24) differing++;
        sampled++;
      }
    }
    return sampled === 0 ? 0 : differing / sampled;
  },

  poster: function (quality) {
    const canvas = document.querySelector('canvas');
    if (!canvas) throw new Error('no canvas');
    return canvas.toDataURL('image/webp', quality);
  },

  // A smaller still for the library card in one frame shape (D-150).
  posterAt: function (quality, shortEdge) {
    const canvas = document.querySelector('canvas');
    if (!canvas) throw new Error('no canvas');
    const scale = Math.min(1, shortEdge / Math.min(canvas.width, canvas.height));
    const out = document.createElement('canvas');
    out.width = Math.round(canvas.width * scale);
    out.height = Math.round(canvas.height * scale);
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('no context');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, out.width, out.height);
    return out.toDataURL('image/webp', quality);
  },

  record: function (ms, fps, bitrate) {
    const canvas = document.querySelector('canvas');
    if (!canvas) throw new Error('no canvas');

    const stream = canvas.captureStream(fps);
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : 'video/webm';

    const recorder = new MediaRecorder(stream, { mimeType: mimeType, videoBitsPerSecond: bitrate });
    const chunks = [];

    // How many frames the stream carried: a busy machine draws fewer, and the loop stutters (D-186).
    let frames = 0;
    const counter = new MediaStreamTrackProcessor({ track: stream.getVideoTracks()[0].clone() }).readable.getReader();
    (function count() {
      counter.read().then(function (next) {
        if (next.done) return;
        frames++;
        next.value.close();
        count();
      }, function () {});
    })();

    return new Promise(function (resolvePromise, rejectPromise) {
      recorder.ondataavailable = function (event) {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onerror = function () { rejectPromise(new Error('MediaRecorder failed')); };
      recorder.onstop = function () {
        const blob = new Blob(chunks, { type: 'video/webm' });
        const reader = new FileReader();
        reader.onloadend = function () { resolvePromise({ data: String(reader.result), frames: frames }); };
        reader.onerror = function () { rejectPromise(new Error('could not read the recorded blob')); };
        reader.readAsDataURL(blob);
      };

      recorder.start();
      setTimeout(function () { recorder.stop(); counter.cancel(); }, ms);
    });
  }
};
`;

type Result = { id: string; posterKB: number; loopKB: number; aspectsChecked: number };

/**
 * `npm run thumbs -- <id|category fragment> …` regenerates only what matches.
 *
 * The loop is captured with MediaRecorder, so re-running the whole set rewrites
 * every .webm with slightly different bytes. With three templates that was
 * noise; at §15's twenty-five it is a diff nobody can read. Matching is a
 * case-insensitive substring of the id or the category.
 */
function selected(): readonly TemplateSummary[] {
  const filters = process.argv.slice(2).filter((arg) => !arg.startsWith('--')).map((arg) => arg.toLowerCase());
  // Unlisted templates never appear on a library card, so they have no
  // thumbnail to make — Blank's would be an empty frame (D-097).
  const listed = TEMPLATE_MANIFEST.filter((t) => t.listed !== false);
  // `--missing`: only designs still lacking a frame-shape still, so a long run can resume.
  const pending = MISSING_ONLY
    ? listed.filter((t) => t.supportedAspects.some((aspect) => !existsSync(resolve(OUT_DIR, `${t.id}.${aspect.replace(':', 'x')}.webp`))))
    : listed;
  if (filters.length === 0) return sharded(pending);

  const matched = pending.filter((t) =>
    filters.some((f) => t.id.toLowerCase().includes(f) || t.category.toLowerCase().includes(f)),
  );
  if (matched.length === 0 && !MISSING_ONLY) {
    throw new Error(`Nothing matches ${filters.join(', ')}. Known ids: ${TEMPLATE_MANIFEST.map((t) => t.id).join(', ')}`);
  }
  return sharded(matched);
}

function sharded(list: readonly TemplateSummary[]): readonly TemplateSummary[] {
  if (!SHARD) return list;
  const part = Number(SHARD[1]);
  const parts = Number(SHARD[2]);
  return list.filter((_, i) => i % parts === part - 1);
}

async function main(): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true });
  const wanted = selected();

  const browser = await chromium.launch({
    // A machine whose installed Chromium is not the one this Playwright expects names it here.
    ...(process.env['THUMBS_CHROMIUM'] ? { executablePath: process.env['THUMBS_CHROMIUM'] } : {}),
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  page.on('pageerror', (error) => {
    console.error(`  page error: ${error.message}`);
  });

  // Re-injected after every navigation, since each load clears the page.
  await page.addInitScript({ content: PAGE_HELPERS });

  const results: Result[] = [];
  const failures: string[] = [];

  for (const summary of wanted) {
    try {
      const result = await renderTemplate(page, summary);
      results.push(result);
      console.log(
        `  ${summary.id.padEnd(20)} poster ${String(result.posterKB).padStart(4)} KB` +
        `   loop ${String(result.loopKB).padStart(5)} KB` +
        `   ${result.aspectsChecked} aspects ok`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${summary.id}: ${message}`);
      console.error(`  ${summary.id.padEnd(20)} FAILED — ${message}`);
    }
  }

  await browser.close();

  console.log(`\n${results.length} of ${wanted.length} templates rendered.`);
  if (failures.length > 0) {
    console.error(`\n${failures.length} failure${failures.length === 1 ? '' : 's'}:`);
    for (const failure of failures) console.error(`  ${failure}`);
    process.exitCode = 1;
  }
}

/**
 * A scene design's own length (D-181). The app opens a deep link at its
 * default ten seconds; a design made for twelve then runs a sixth faster and
 * its still, `posterAtMs`, misses the focus peak it was chosen for. The
 * catalogue knows a family design's length; a hand-written one states it in
 * its own file, which this reads rather than loading the template's code.
 */
function sceneLength(summary: TemplateSummary): number | null {
  if (summary.kind !== 'scene') return null;
  const variant = sceneVariant(summary.id);
  if (variant) return variant.durationMs;
  const root = resolve(process.cwd(), 'src/templates');
  for (const folder of readdirSync(root, { withFileTypes: true })) {
    if (!folder.isDirectory() || folder.name.startsWith('_')) continue;
    const file = resolve(root, folder.name, `${summary.id}.ts`);
    if (!existsSync(file)) continue;
    const found = /defaultDurationMs:\s*([\d_]+)/.exec(readFileSync(file, 'utf8'));
    return found?.[1] ? Number(found[1].replace(/_/g, '')) : null;
  }
  return null;
}

async function renderTemplate(page: Page, summary: TemplateSummary): Promise<Result> {
  // §7: verify every declared aspect actually renders, not just the poster one.
  const posterAt = summary.posterAtMs ?? DEFAULT_POSTER_AT_MS;
  const settleMs = summary.kind === 'ad' ? 1_800 : 700;

  /*
   * A design of words alone on a plain ground is mostly ground: a headline
   * across a wide frame inks under 2% of it, and was being called blank. Such
   * designs (no photo slots, D-119) need only show something; a blank frame
   * is still 0%.
   */
  const wordsOnly = summary.photoSlots.max === 0;
  const length = sceneLength(summary);
  const least = wordsOnly ? 0.004 : 0.02;
  let aspectsChecked = 0;
  for (const aspect of summary.supportedAspects) {
    await openTemplate(page, summary.id, aspect, posterAt, settleMs, length);
    const coverage = await frameCoverage(page);
    if (coverage < least) {
      throw new Error(`renders blank at ${aspect} (coverage ${(coverage * 100).toFixed(1)}%)`);
    }
    aspectsChecked++;
    /*
     * The library shows each design in the frame shape chosen (D-150): a
     * landscape card for 16:9, a tall one for 9:16. The frame is already on
     * screen for the check above, so its still costs one encode.
     */
    const still = await page.evaluate(
      (o: { q: number; edge: number }) => (globalThis as unknown as { __thumb: { posterAt: (q: number, e: number) => string } }).__thumb.posterAt(o.q, o.edge),
      { q: STILL_QUALITY, edge: ASPECT_POSTER_SHORT_EDGE },
    );
    await writeFile(resolve(OUT_DIR, `${summary.id}.${aspect.replace(':', 'x')}.webp`), decodeDataUrl(still));
  }

  // `--posters`: the frame-shape stills only, leaving the main poster and loop as they are.
  if (POSTERS_ONLY) return { id: summary.id, posterKB: 0, loopKB: 0, aspectsChecked };

  // Poster is taken at the template's own first supported aspect, which is the
  // shape it was designed against.
  const posterAspect = summary.supportedAspects[0] ?? '9:16';
  await openTemplate(page, summary.id, posterAspect, posterAt, settleMs, length);

  const posterData = await page.evaluate(
    (q: number) => (globalThis as unknown as { __thumb: { poster: (n: number) => string } }).__thumb.poster(q),
    POSTER_QUALITY,
  );
  const posterBytes = decodeDataUrl(posterData);
  await writeFile(resolve(OUT_DIR, `${summary.id}.webp`), posterBytes);

  /*
   * Loop: play from the start and record the canvas stream. MediaRecorder
   * records in real time, so on a busy machine a heavy design draws fewer
   * frames than the loop asks for and plays back in jerks. A take that
   * carried under 44 of its 48 frames is recorded again, and the fullest of
   * LOOP_TAKES is kept; one still short is named in the log (D-186).
   */
  const wanted = (LOOP_MS / 1000) * LOOP_FPS;
  let best: { data: string; frames: number } | null = null;
  for (let take = 0; take < LOOP_TAKES && (best === null || best.frames < wanted - 4); take++) {
    await openTemplate(page, summary.id, posterAspect, null, settleMs, length);
    const recorded = await page.evaluate(
      (o: { ms: number; fps: number; bitrate: number }) =>
        (globalThis as unknown as {
          __thumb: { record: (ms: number, fps: number, bitrate: number) => Promise<{ data: string; frames: number }> };
        }).__thumb.record(o.ms, o.fps, o.bitrate),
      { ms: LOOP_MS, fps: LOOP_FPS, bitrate: LOOP_BITRATE },
    );
    if (best === null || recorded.frames > best.frames) best = recorded;
  }
  if (best === null) throw new Error('no loop recorded');
  if (best.frames < wanted - 4) console.warn(`  ${summary.id}: loop carried ${best.frames} of ${wanted} frames; run it again on a quieter machine`);
  const loopBytes = decodeDataUrl(best.data);
  await writeFile(resolve(OUT_DIR, `${summary.id}.webm`), loopBytes);

  return {
    id: summary.id,
    posterKB: Math.round(posterBytes.length / 1024),
    loopKB: Math.round(loopBytes.length / 1024),
    aspectsChecked,
  };
}

async function openTemplate(
  page: Page,
  id: string,
  aspect: string,
  frozenMs: number | null,
  settleMs = 700,
  durationMs: number | null = null,
): Promise<void> {
  const params = new URLSearchParams({ template: id, aspect, thumb: String(THUMB_SHORT_EDGE) });
  if (frozenMs !== null) params.set('frozen', String(frozenMs));
  if (durationMs !== null) params.set('duration', String(durationMs));

  await page.goto(`${BASE_URL}/?${params.toString()}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('canvas');
  // Templates load lazily (D-029) and sample photos are fetched; give both a
  // moment to land before judging the frame. An ad template also has to expand
  // and fetch every one of its beats, which is several more round trips.
  await page.waitForTimeout(settleMs);
}

/** Delegates to the injected page helper; see PAGE_HELPERS. */
async function frameCoverage(page: Page): Promise<number> {
  return page.evaluate(
    () => (globalThis as unknown as { __thumb: { coverage: () => number } }).__thumb.coverage(),
  );
}

function decodeDataUrl(dataUrl: string): Buffer {
  const base64 = dataUrl.split(',')[1];
  if (!base64) throw new Error('empty data URL');
  return Buffer.from(base64, 'base64');
}

main().catch((error: unknown) => {
  console.error('thumbs failed:', error);
  process.exitCode = 1;
});
