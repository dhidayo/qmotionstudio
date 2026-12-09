import { roleFill, type Layer } from '@/core/types';
import type { SceneInputs } from '@/document/types';
import type { BuildContext } from '../buildContext';
import { pick, text, type SceneVariant } from '../catalog';
import type { SceneTemplate, TextSlotDef } from '../schema';
import { backgroundLayer } from '../_shared/chrome';
import { fillSlots } from '../_shared/photo';
import { cardCount, cardProps, clamp01, defineScene, depthGroup, easeInOut, easeOutBack, FOCUS, headlineAndStage, headlineSlot, isTall, kf, labelSlot, lerp, part, placeText, rect, sampled, shapeSlot, turnsIn, visitedCard, type Pose, type Stage } from './kit';
import { listEntries } from '../_shared/numbering';
import { slotWords } from '../_shared/text';
import { BOLD, boldPeak, focusIn, roomyPoint, scaled } from './emphasis';

/**
 * Timeline (D-119): a story in milestones — a company's history, a project's
 * phases, a year in review. A line runs through the photographs and a
 * playhead travels it, bringing each milestone forward as it arrives, with
 * its label (a year, a phase) beside it.
 *
 * The milestone the playhead is at is the one in focus (D-157): it grows away
 * from the line — the edge nearest the line stays put, so it never covers the
 * line or a label — while the others step back and darken.
 *
 * The line is a part, and so is each stop, which moves with its milestone's
 * words (D-159); each milestone — a year, a phase — is typed into on its own.
 */

type Shape = 'track' | 'arc' | 'zigzag' | 'spine' | 'metro' | 'hang' | 'focus';

const SHAPES: readonly Shape[] = ['track', 'arc', 'zigzag', 'spine', 'metro', 'hang', 'focus'];

export function create(variant: SceneVariant): SceneTemplate {
  const p = variant.params;
  const shape = pick<Shape>(p, 'shape', SHAPES, 'track');
  const headline = headlineSlot(text(p, 'headline', 'Our journey'), {}, 50);
  const labels: TextSlotDef = { ...labelSlot('milestones', 'Milestones, separated by commas', text(p, 'milestones', '2019, 2020, 2021, 2022, 2023, 2024, 2025'), {}, 140), list: 'words' };

  const build = (inputs: SceneInputs, ctx: BuildContext): Layer[] => {
    const { durationMs, design } = ctx;
    // A stop for each photograph (D-185): a stop is a milestone with its own words, so five days are
    // five stops, not a sixth that shows the first day's photograph again. With none, the design's own number.
    const n = inputs.photos.length > 0 ? Math.max(3, Math.min(inputs.photos.length, variant.photos.max)) : cardCount(inputs, variant, 3);
    const photos = fillSlots(inputs.photos, n);
    const { headline: head, stage } = headlineAndStage(ctx, inputs, headline);
    const u = Math.min(design.w, design.h);
    const vertical = shape === 'spine' || (isTall(stage) && shape !== 'arc' && shape !== 'hang');
    // Read the way an entry typed on the picture is written back (D-159).
    const words = listEntries(slotWords(labels, inputs));

    // Where each milestone sits along the path, 0 → 1.
    const along = (i: number): number => (n === 1 ? 0.5 : i / (n - 1));
    // Since D-181 a line with all its photographs on one side runs near the far
    // edge, so the milestone in focus has most of the stage to grow into.
    const twoSided = shape === 'zigzag' || shape === 'spine';
    const lean = twoSided ? 0 : vertical ? -0.32 : shape === 'track' || shape === 'focus' ? 0.3 : shape === 'metro' ? -0.3 : 0;
    const point = (s: number): { x: number; y: number; angle: number } => {
      if (vertical) return { x: stage.cx + stage.w * lean, y: lerp(stage.cy - stage.h * 0.42, stage.cy + stage.h * 0.42, s), angle: 90 };
      const x = lerp(stage.cx - stage.w * 0.44, stage.cx + stage.w * 0.44, s);
      if (shape === 'arc') return { x, y: stage.cy + stage.h * 0.36 - Math.sin(s * Math.PI) * stage.h * 0.4, angle: Math.cos(s * Math.PI) * -36 };
      if (shape === 'hang') return { x, y: stage.cy - stage.h * 0.4 + Math.sin(s * Math.PI) * stage.h * 0.08, angle: Math.cos(s * Math.PI) * 8 };
      return { x, y: stage.cy + stage.h * lean, angle: 0 };
    };

    // The playhead: travels the line once, moving to each milestone at the
    // start of its turn and resting there for the rest of it.
    // Paced (D-183): a stop is a turn of at least `PACE.turnMs`; where the
    // scene is too short for every milestone, the playhead stops at fewer of
    // them — the first, the last and some spread between — and passes the
    // rest, which arrive on the line without taking the focus.
    const stops = turnsIn(durationMs, n);
    const turn = durationMs / stops;
    const stopAt = (k: number): number => visitedCard(k, n, stops);
    const stopped = new Set(Array.from({ length: stops }, (_, k) => stopAt(k)));
    const playhead = (ms: number): number => {
      const k = Math.min(stops - 1, Math.floor(ms / turn));
      const local = (ms - k * turn) / turn;
      const from = stopAt(Math.max(0, k - 1)) / Math.max(1, n - 1);
      const to = stopAt(k) / Math.max(1, n - 1);
      return lerp(from, to, easeInOut(local / 0.35));
    };
    /** When the playhead reaches milestone `i`: the start of the turn that carries it there. */
    const reachedMs = (i: number): number => {
      for (let k = 0; k < stops; k++) if (stopAt(k) >= i) return k * turn;
      return durationMs;
    };

    const layers: Layer[] = [backgroundLayer(inputs, ctx)];

    // The line itself, drawn as short segments so it can bend: one part (D-159).
    const segments = 40;
    const line: Layer[] = [];
    for (let k = 0; k < segments; k++) {
      const a = point(k / segments);
      const b = point((k + 1) / segments);
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      line.push(rect(ctx, 'line', {
        w: len + 1, h: Math.max(3, u * 0.006), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
        fill: shape === 'metro' ? roleFill('accent') : roleFill('ink', 0.3),
        tracks: { rotation: [kf(0, (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI)], opacity: [kf(k * 18, 0), kf(k * 18 + 200, 1)] },
      }));
    }
    layers.push(part(ctx, 'line', shapeSlot('line', 'The line', { tint: shape === 'metro' ? 'accent' : 'ink' }), { x: stage.cx, y: stage.cy }, line));

    // On a vertical line, as big as the gap between stops and half the width allow.
    const size = vertical
      ? Math.min(stage.w * 0.36, (stage.h * 0.84 / Math.max(1, n - 1)) * 1.25)
      : Math.min(stage.w, stage.h) * 0.22 * (shape === 'focus' ? 1.1 : 1);
    const cards: Layer[] = [];
    photos.forEach((photo, i) => {
      const s = along(i);
      const at = point(s);
      const side = twoSided || (vertical && lean === 0) ? (i % 2 === 0 ? -1 : 1) : vertical ? 1 : -1;
      const offset = shape === 'hang' ? size * 0.62 : shape === 'metro' ? size * 0.75 : shape === 'track' || shape === 'focus' ? -size * 0.7 : size * 0.72 * side;
      const home = vertical ? { x: at.x + side * size * 0.85, y: at.y } : { x: at.x, y: at.y + (shape === 'zigzag' || shape === 'arc' ? (shape === 'arc' ? -size * 0.75 : offset) : offset) };
      const props = shape === 'hang' ? { ...cardProps(photo, size, inputs, u), border: { inset: 0, paint: roleFill('ink', 0.9), width: Math.max(5, u * 0.012) } } : cardProps(photo, size, inputs, u);
      const box = { w: props.w, h: props.h };
      // Which way is away from the line: the card grows that way.
      const away = vertical ? { x: side, y: 0 } : { x: 0, y: Math.sign(home.y - at.y) || -1 };
      // Out of focus a milestone is a little smaller than its card (the shared
      // rest size); the Focus timeline keeps its others smaller still.
      const rest = shape === 'focus' ? 0.72 : 0.87;
      // Its side of the line (D-181): the photograph in focus grows over the
      // others there, but never over the line or a label, which sit across it.
      const clear = u * 0.035;
      const room: Stage = (() => {
        const left = stage.cx - stage.w / 2;
        const top = stage.cy - stage.h / 2;
        if (vertical) {
          const x0 = away.x > 0 ? at.x + clear : left;
          const x1 = away.x > 0 ? left + stage.w : at.x - clear;
          // On a line with photographs both sides, the neighbours' labels share this side: stay between them.
          let y0 = twoSided && i > 0 ? point(along(i - 1)).y + u * 0.09 : top;
          let y1 = twoSided && i < n - 1 ? point(along(i + 1)).y - u * 0.04 : top + stage.h;
          // Never less room than the card has at rest: the stage's edge comes first.
          const short = box.h * 1.05 - (y1 - y0);
          if (short > 0) {
            y0 = Math.max(top, y0 - short / 2);
            y1 = Math.min(top + stage.h, y0 + box.h * 1.05);
            y0 = Math.max(top, y1 - box.h * 1.05);
          }
          return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: Math.max(0, y1 - y0) };
        }
        // Clear of the line wherever it runs, and of the neighbours' labels beside it when they share this side.
        const ys = Array.from({ length: 21 }, (_, k) => point(k / 20).y);
        const gap = twoSided ? u * 0.12 : clear;
        const y0 = away.y < 0 ? top : Math.max(...ys) + gap;
        const y1 = away.y < 0 ? Math.min(...ys) - gap : top + stage.h;
        return { cx: stage.cx, cy: (y0 + y1) / 2, w: stage.w, h: Math.max(0, y1 - y0) };
      })();
      // A print that sways on its line steadies as it comes into focus, but keeps the room of what swing is left.
      const steady = 0.7;
      const swing = shape === 'hang' ? ((Math.abs(at.angle) * 0.5 + 5) * (1 - steady) * Math.PI) / 180 : 0;
      const swung = { w: box.w * Math.cos(swing) + box.h * Math.sin(swing), h: box.w * Math.sin(swing) + box.h * Math.cos(swing) };
      const peak = boldPeak(room, swung, BOLD.fill, shape === 'focus' ? 1.2 : 1.12);
      const pose = (ms: number): Pose => {
        const head = playhead(ms);
        // A milestone the playhead passes without stopping arrives, but is not the focus.
        const near = stopped.has(i) ? 1 - Math.min(1, Math.abs(head - s) * Math.max(1, n - 1)) : 0;
        const arrived = clamp01((head - s) * Math.max(1, n - 1) + 1);
        const pop = Math.max(0.001, easeOutBack(arrived));
        const sway = shape === 'hang' ? Math.sin(ms / 700 + i) * 5 : 0;
        const base: Pose = { x: home.x, y: home.y, scale: rest, rotation: shape === 'hang' ? at.angle * 0.5 + sway : 0, opacity: clamp01(arrived * 2), z: near };
        const f = easeInOut(near);
        const focused = focusIn(base, f, room, box, peak, shape === 'hang' ? { straighten: steady } : {});
        // Grown from the edge nearest the line rather than from the middle.
        const grow = ((focused.scaleY ?? 1) - rest * FOCUS.rest) / 2;
        const from = roomyPoint(room, { x: focused.x + away.x * grow * box.w, y: focused.y + away.y * grow * box.h }, swung, focused.scaleY ?? 1);
        return scaled({ ...focused, x: from.x, y: from.y }, Math.min(1, pop) + Math.max(0, pop - 1) * (1 - f));
      };
      cards.push({ id: ctx.id('milestone'), type: 'image', startMs: 0, endMs: durationMs, tracks: sampled(0, durationMs, 70, pose), props });

      // The station, and its label: the stop moves with its milestone's words (D-159).
      const entry = `text:${labels.id}#${i}`;
      layers.push(rect(ctx, 'stop', {
        slot: shapeSlot(`stop${i + 1}`, `Stop ${i + 1}`), ...(i < words.length ? { follows: entry } : {}),
        w: u * (shape === 'metro' ? 0.04 : 0.026), h: u * (shape === 'metro' ? 0.04 : 0.026), x: at.x, y: at.y, ellipse: true,
        fill: shape === 'metro' ? roleFill('bg') : roleFill('accent'), stroke: { paint: roleFill('accent'), width: Math.max(3, u * 0.006) },
        tracks: sampled(0, durationMs, 80, (ms) => { const near = stopped.has(i) ? 1 - Math.min(1, Math.abs(playhead(ms) - s) * Math.max(1, n - 1)) : 0; return { x: at.x, y: at.y, scale: 1 + near * 0.5 }; }),
      }));
      const label = entryText(ctx, labels, inputs, {
        sizePx: u * 0.034, maxWidthPx: size * 1.4,
        x: vertical ? at.x - side * u * 0.04 : at.x,
        y: vertical ? at.y - u * 0.02 : at.y + (offset < 0 || shape === 'arc' ? u * 0.03 : -u * 0.075),
        anchorX: vertical ? (side < 0 ? 0 : 1) : 0.5,
        fill: roleFill('accent'),
        reveal: { kind: 'kinetic', unit: 'line', motion: 'rise', startMs: Math.max(0, reachedMs(i) - 200), durationMs: 450, staggerMs: 0 },
        item: i,
        label: `Milestone ${i + 1}`,
      }, words[i] ?? '');
      // Each label is its own milestone from the list, typed into on its own (D-159).
      if (i < words.length) layers.push(label.layer);
    });

    layers.push(depthGroup(ctx, 'milestones', cards), head);
    return layers;
  };

  return defineScene(variant, { textSlots: [headline, labels], build });
}

/** One entry of a list, measured and drawn as its own words. */
function entryText(ctx: BuildContext, slot: TextSlotDef, inputs: SceneInputs, options: Parameters<typeof placeText>[3], words: string): ReturnType<typeof placeText> {
  return placeText(ctx, slot, { ...inputs, texts: { ...inputs.texts, [slot.id]: words } }, options);
}
