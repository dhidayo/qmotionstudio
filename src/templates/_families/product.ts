import { colorFill, roleFill, type Keyframe, type Layer, type PaletteRole, type Reveal, type Tracks } from '@/core/types';
import type { SceneInputs } from '@/document/types';
import type { BuildContext } from '../buildContext';
import { pick, text, type SceneVariant } from '../catalog';
import type { SceneTemplate, TextSlotDef } from '../schema';
import { backgroundLayer, contentFloor } from '../_shared/chrome';
import { baseToFit, fillSlots, photoProps, untagged } from '../_shared/photo';
import { cardProps, defineScene, depthGroup, FOCUS, glow, headlineSlot, kf, labelSlot, lerp, measureSlot, part, placeText, rect, sampled, shapeSlot, sublineSlot, type Pose, type Stage } from './kit';
import { BOLD, boldPeak, focusIn, roomyPoint, settleInto, turnsAlong, type Box } from './emphasis';

/**
 * Product Display (D-119): one product, or a few, shown the way a launch
 * page shows them — in a spotlight, with callouts pointing at what matters,
 * in every colour it comes in, on a shelf, before and after, turning on a
 * plinth, beside its specs, with its price.
 *
 * Where several products share the frame — the finishes, the lineup, the
 * range — once they have all arrived the light moves from one to the next
 * (D-157): the one in turn grows up from where it stands, so it never leaves
 * its shelf or covers its name, and the others step back and darken.
 *
 * Every shelf, badge, swatch, callout, bullet, plinth, lens and box is a part
 * (D-159): picked, recoloured, moved and deleted. A spec's bullet moves with
 * its words, a swatch and the NEW badge with their product, the line through
 * the old price with that price. A callout's dot stays on its product and its
 * line reaches to its words wherever they are dragged (D-170).
 */

/** Emphasis for a product standing on something: it grows upward, its foot where it was. */
function grownUp(base: Pose, f: number, area: Stage, box: Box, wanted: number): Pose {
  const focused = focusIn(base, f, area, box, wanted);
  const size = focused.scaleY ?? 1;
  const lift = ((size - (base.scaleY ?? base.scale ?? 1) * FOCUS.rest) * box.h) / 2;
  const at = roomyPoint(area, { x: focused.x, y: focused.y - lift }, box, size);
  return { ...focused, x: at.x, y: at.y };
}

type Kind =
  | 'spotlight' | 'callouts' | 'finishes' | 'lineup' | 'compare' | 'turntable'
  | 'spec' | 'price' | 'detail' | 'arrival' | 'range' | 'unbox';

const KINDS: readonly Kind[] = ['spotlight', 'callouts', 'finishes', 'lineup', 'compare', 'turntable', 'spec', 'price', 'detail', 'arrival', 'range', 'unbox'];

const RISE = (startMs: number): Reveal => ({ kind: 'kinetic', unit: 'word', motion: 'rise', startMs, durationMs: 600, staggerMs: 80 });
const LINE = (startMs: number): Reveal => ({ kind: 'kinetic', unit: 'line', motion: 'rise', startMs, durationMs: 600, staggerMs: 100 });

export function create(variant: SceneVariant): SceneTemplate {
  const p = variant.params;
  const kind = pick<Kind>(p, 'kind', KINDS, 'spotlight');
  const headline = headlineSlot(text(p, 'headline', 'Meet the new one'), {}, 60);
  const subline = sublineSlot(text(p, 'subline', 'Designed for everyday life'));
  const label = (id: string, name: string, fallback: string): TextSlotDef => labelSlot(id, name, text(p, id, fallback));
  const slots: TextSlotDef[] = [headline];
  const extra: Record<Kind, TextSlotDef[]> = {
    spotlight: [subline],
    callouts: [label('point1', 'First point', 'All-day battery'), label('point2', 'Second point', 'Water resistant'), label('point3', 'Third point', 'Recycled materials')],
    finishes: [subline],
    lineup: [subline],
    compare: [label('before', 'Before', 'Before'), label('after', 'After', 'After')],
    turntable: [subline],
    spec: [label('spec1', 'First spec', '12-hour battery'), label('spec2', 'Second spec', 'Weighs 240 g'), label('spec3', 'Third spec', 'Two-year warranty')],
    price: [label('price', 'Price', '$129'), label('was', 'Was', '$159')],
    detail: [subline],
    arrival: [label('badge', 'Badge', 'NEW'), subline],
    range: [label('name1', 'First name', 'Classic'), label('name2', 'Second name', 'Sport'), label('name3', 'Third name', 'Pro')],
    unbox: [subline],
  };
  slots.push(...extra[kind]);
  const counts: Record<Kind, number> = { spotlight: 1, callouts: 1, finishes: 4, lineup: 5, compare: 2, turntable: 1, spec: 1, price: 1, detail: 1, arrival: 1, range: 3, unbox: 1 };

  const build = (inputs: SceneInputs, ctx: BuildContext): Layer[] => {
    const { design, safe, durationMs } = ctx;
    const u = Math.min(design.w, design.h);
    const cx = design.w / 2;
    const tall = design.h > design.w * 1.15;
    const wide = design.w > design.h * 1.15;
    const n = Math.max(1, Math.min(inputs.photos.length || counts[kind], counts[kind]));
    const photos = fillSlots(inputs.photos, counts[kind] === 1 ? 1 : n);
    const layers: Layer[] = [backgroundLayer(inputs, ctx)];
    const slot = (id: string): TextSlotDef => slots.find((s) => s.id === id) ?? headline;
    const floor = contentFloor(design, safe);

    // A headline at the top and the room below it, which most kinds use.
    const headSize = u * 0.07;
    const head = measureSlot(ctx, headline, inputs, headSize, safe.w * 0.9);
    const stageTop = safe.y + head.height + u * 0.05;
    const stageH = floor - stageTop - (slots.includes(subline) ? u * 0.09 : 0);
    const stageCy = stageTop + stageH / 2;
    const topHeadline = (startMs = 250): void => {
      layers.push(placeText(ctx, headline, inputs, { sizePx: headSize, maxWidthPx: safe.w * 0.9, x: cx, y: safe.y, reveal: RISE(startMs) }).layer);
    };
    const bottomSubline = (startMs: number): void => {
      layers.push(placeText(ctx, subline, inputs, { sizePx: u * 0.036, maxWidthPx: safe.w * 0.85, x: cx, y: floor - u * 0.06, fill: roleFill('inkMuted'), reveal: LINE(startMs) }).layer);
    };
    const hero = (size: number, at: { x: number; y: number }, tracks: Tracks, index = 0, shadow = true): Layer => {
      const photo = photos[index] ?? photos[0];
      if (!photo) throw new Error('product: no photo slot');
      return { id: ctx.id('product'), type: 'image', startMs: 0, endMs: durationMs, tracks: { x: [kf(0, at.x)], y: [kf(0, at.y)], ...tracks }, props: cardProps(photo, size, inputs, u, shadow) };
    };

    // The size that makes the one product fill this much of the width and height it has (D-181), whatever its frame.
    const fitted = (w: number, h: number): number => baseToFit(photos[0]?.frame ?? '1:1', w, h);

    switch (kind) {
      case 'spotlight':
      case 'arrival':
      case 'unbox': {
        topHeadline();
        // Bold (D-181): the product takes most of the stage; the box it comes out of needs room below and its flaps either side.
        const size = kind === 'unbox' ? fitted(safe.w * 0.66, stageH * 0.76) : fitted(safe.w * 0.84, stageH * 0.9);
        layers.push(glow(ctx, { x: cx, y: stageCy }, size * 2.2, 0.32));
        if (kind === 'unbox') {
          // The box: a lid that lifts and two flaps that fall open, then the product rises out.
          const boxW = size * 1.05;
          const boxTop = stageCy + size * 0.18;
          layers.push(hero(size, { x: cx, y: stageCy }, { y: [kf(600, boxTop + size * 0.6), kf(1700, stageCy, 'outBack')], opacity: [kf(600, 0), kf(900, 1)] }));
          const pieces: Layer[] = [rect(ctx, 'box', { w: boxW, h: size * 0.5, x: cx, y: boxTop, anchorY: 0, radius: u * 0.012, fill: roleFill('surface'), stroke: { paint: roleFill('ink', 0.14), width: Math.max(1, u * 0.002) } })];
          // Two lid flaps, hinged at the box's outer edges, swing open outwards.
          for (const side of [-1, 1]) {
            pieces.push(rect(ctx, 'flap', {
              // As long as half the box, but short enough that, swung open, they stay in the frame.
              w: Math.min(boxW / 2, (design.w - boxW) * 0.9), h: size * 0.05, x: cx + (side * boxW) / 2, y: boxTop, anchorX: side < 0 ? 0 : 1, anchorY: 1,
              fill: roleFill('accent'), radius: u * 0.006,
              tracks: { rotation: [kf(250, 0), kf(800, side * -120, 'outBack')] },
            }));
          }
          // The box and its flaps, one part (D-159).
          layers.push(part(ctx, 'boxPart', shapeSlot('box', 'Box', { tint: 'surface' }), { x: cx, y: boxTop + size * 0.25 }, pieces));
        } else {
          layers.push(hero(size, { x: cx, y: stageCy }, {
            scaleX: [kf(0, 0.86), kf(900, 1, 'outCubic'), kf(durationMs, 1.05, 'linear')],
            scaleY: [kf(0, 0.86), kf(900, 1, 'outCubic'), kf(durationMs, 1.05, 'linear')],
            opacity: [kf(0, 0), kf(600, 1)],
          }));
        }
        if (kind === 'arrival') {
          const r = u * 0.11;
          // On the product's corner, but kept inside the safe area however large the product is.
          const bx = Math.min(cx + size * 0.42, safe.x + safe.w - r);
          const by = stageCy - size * 0.48;
          // The badge and its word, one part typed into, that moves with the product (D-159).
          layers.push(part(ctx, 'badge', shapeSlot('badge', 'NEW badge', { text: { slot: 'badge' } }), { x: bx, y: by }, [
            rect(ctx, 'badgeShape', { w: r * 2, h: r * 2, x: bx, y: by, ellipse: true, fill: roleFill('accent'), tracks: { scaleX: [kf(1100, 2), kf(1450, 1, 'outBack')], scaleY: [kf(1100, 2), kf(1450, 1, 'outBack')], opacity: [kf(1100, 0), kf(1250, 1)], rotation: [kf(1100, -25), kf(1450, -12, 'outBack')] } }),
            inside(placeText(ctx, slot('badge'), inputs, { sizePx: u * 0.05, maxWidthPx: r * 1.8, x: bx, y: by - u * 0.033, fill: roleFill('onAccent'), reveal: { kind: 'fade', startMs: 1300, durationMs: 200 }, tracks: { rotation: [kf(0, -12)] } }).layer),
          ], { follows: 'photo:0' }));
        }
        bottomSubline(1200);
        break;
      }

      case 'callouts': {
        topHeadline();
        const size = Math.min(stageH * 0.78, u * (wide ? 0.54 : 0.6));
        layers.push(glow(ctx, { x: cx, y: stageCy }, size * 2, 0.22));
        layers.push(hero(size, { x: cx, y: stageCy }, { opacity: [kf(0, 0), kf(600, 1)], scaleX: [kf(0, 0.9), kf(800, 1)], scaleY: [kf(0, 0.9), kf(800, 1)] }));
        // Three callouts: a dot on the product, a leader line out, the words at its end.
        const spots = [
          { dx: -0.28, dy: -0.22, side: -1 },
          { dx: 0.3, dy: 0.02, side: 1 },
          { dx: -0.22, dy: 0.3, side: -1 },
        ];
        spots.forEach((spot, i) => {
          const at = 900 + i * Math.min(700, durationMs * 0.12);
          const dotX = cx + spot.dx * size;
          const dotY = stageCy + spot.dy * size;
          // The words sit against the safe edge on their side, so they never run
          // off the frame however narrow it is; the leader spans the gap.
          const edgeX = spot.side < 0 ? safe.x : safe.x + safe.w;
          const textW = Math.max(u * 0.16, Math.abs(edgeX - dotX) - size * 0.08);
          const reach = Math.max(u * 0.03, Math.abs(edgeX - dotX) - Math.min(textW, u * 0.3) - u * 0.02);
          const endX = dotX + spot.side * reach;
          /*
           * The dot and its line, one part (D-159). It stays on the product and
           * moves with it; when the words are dragged, the line reaches to them
           * and the dot stays where it points (D-170).
           */
          layers.push(part(ctx, 'callout', shapeSlot(`callout${i + 1}`, `Callout ${i + 1}'s line`), { x: dotX, y: dotY }, [
            rect(ctx, 'dot', { w: u * 0.025, h: u * 0.025, x: dotX, y: dotY, ellipse: true, fill: roleFill('accent'), stroke: { paint: roleFill('bg'), width: Math.max(2, u * 0.004) }, tracks: { scaleX: [kf(at, 0), kf(at + 250, 1, 'outBack')], scaleY: [kf(at, 0), kf(at + 250, 1, 'outBack')] } }),
            rect(ctx, 'leader', { w: reach, h: Math.max(2, u * 0.003), x: dotX, y: dotY, anchorX: spot.side < 0 ? 1 : 0, fill: roleFill('accent'), tracks: { scaleX: [kf(at + 150, 0), kf(at + 500, 1, 'outCubic')] }, reaches: `text:point${i + 1}` }),
          ], { follows: 'photo:0' }));
          layers.push(placeText(ctx, slot(`point${i + 1}`), inputs, {
            sizePx: u * 0.036, maxWidthPx: Math.min(textW, u * 0.3), x: endX + spot.side * u * 0.012, y: dotY - u * 0.024, anchorX: spot.side < 0 ? 1 : 0,
            reveal: { kind: 'kinetic', unit: 'line', motion: spot.side < 0 ? 'slideRight' : 'slideLeft', startMs: at + 400, durationMs: 450, staggerMs: 0 },
          }).layer);
        });
        break;
      }

      case 'finishes':
      case 'range': {
        topHeadline();
        const count = photos.length;
        // The range stands in one row, low on a stage that is not wide, so the one in the light has the room above to grow into (D-181).
        const cols = tall && count > 2 && kind !== 'range' ? 2 : count;
        const rows = Math.ceil(count / cols);
        const cellW = safe.w / cols;
        const cellH = stageH / rows;
        const size = Math.min(cellW * 0.82, cellH * (kind === 'range' ? 0.7 : 0.72));
        const swatches = [roleFill('accent'), roleFill('ink'), roleFill('inkMuted'), colorFill('#c9a227'), roleFill('surface')];
        // Once every product is in, the light moves along them.
        const settled = 400 + (count - 1) * 180 + (kind === 'range' ? 700 : 500);
        // The products sort by depth, so the one in the light comes in front of its neighbours; names and swatches stay on top.
        const products: Layer[] = [];
        const above: Layer[] = [];
        photos.forEach((_, i) => {
          const col = i % cols;
          const row = Math.floor(i / cols);
          // A short last row is centred, not left hanging.
          const inRow = Math.min(cols, count - row * cols);
          const x = cx + cellW * (col - (inRow - 1) / 2);
          const y = stageTop + cellH * (row + (kind === 'range' && !wide ? 0.66 : 0.45));
          const at = 400 + i * 180;
          const photo = photos[i] ?? photos[0];
          const box: Box = photo ? cardProps(photo, size, inputs, u) : { w: size, h: size };
          const lit = (ms: number): number => turnsAlong(ms, i, count, settled, durationMs);
          /*
           * Bold (D-181): the finish in the light grows over the others, as
           * far as the stage allows. A product of the range has its name under
           * it, so it grows up from where it stands instead, and on a lower
           * row never over the names of the row above.
           */
          const foot = y + box.h / 2;
          const ceiling = row > 0 ? stageTop + cellH * (row - 0.55) + size * 0.62 + u * 0.07 : stageTop;
          const area: Stage = kind === 'finishes' ? { cx, cy: stageCy, w: safe.w, h: stageH } : { cx, cy: (ceiling + foot) / 2, w: safe.w, h: foot - ceiling };
          const peak = boldPeak(area, box, BOLD.fill, 1.16);
          if (kind === 'finishes') {
            // The spotlight moves from one finish to the next.
            products.push(hero(size, { x, y }, {
              ...sampled(0, durationMs, 80, (ms) => {
                const arrive = Math.min(1, Math.max(0, (ms - at) / 500));
                const f = lit(ms);
                const shown = grownUp({ x, y: y + (1 - arrive) * u * 0.06, opacity: arrive }, f, area, box, peak);
                return settleInto(shown, ms, settled);
              }),
            }, i));
            const fill = swatches[i % swatches.length] ?? roleFill('accent');
            // Beside its product (it follows it, D-159), but always in front. Its colour is the finish's: a palette role, or (the gold) its own, which a recolour replaces (D-159).
            const tint: PaletteRole = fill.kind === 'role' && fill.role !== 'onAccent' ? fill.role : 'accent';
            products.push(rect(ctx, 'swatch', { w: u * 0.035, h: u * 0.035, x, y: y + size * 0.62, ellipse: true, fill, stroke: { paint: roleFill('ink', 0.4), width: Math.max(2, u * 0.003) }, tracks: { scaleX: [kf(at + 300, 0), kf(at + 600, 1, 'outBack')], scaleY: [kf(at + 300, 0), kf(at + 600, 1, 'outBack')], z: [kf(0, 99)] }, slot: shapeSlot(`swatch${i + 1}`, `Finish ${i + 1}'s swatch`, { tint }), follows: `photo:${i}` }));
          } else {
            const rise = (ms: number): number => 1 - (1 - Math.min(1, Math.max(0, (ms - at) / 700))) ** 4;
            products.push(hero(size, { x, y }, sampled(0, durationMs, 80, (ms) => {
              const shown = grownUp({ x, y: y + (1 - rise(ms)) * u * 0.08, opacity: Math.min(1, Math.max(0, (ms - at) / 400)) }, lit(ms), area, box, peak);
              return settleInto(shown, ms, settled);
            }), i));
            // The name under the product in turn stays bright; the others quieten.
            const name = placeText(ctx, slot(`name${i + 1}`), inputs, { sizePx: u * 0.04, maxWidthPx: cellW * 0.9, x, y: y + size * 0.62, reveal: LINE(at + 500) }).layer;
            const quiet = sampled(settled - 400, durationMs, 100, (ms) => ({ x, y: 0, opacity: lerp(1, lerp(0.55, 1, lit(ms)), Math.min(1, Math.max(0, (ms - settled + 400) / 400))) })).opacity;
            above.push(quiet ? { ...name, tracks: { ...name.tracks, opacity: quiet.map((key) => ({ ...key, t: key.t + settled - 400 })) } } : name);
          }
        });
        layers.push(depthGroup(ctx, 'products', products), ...above);
        if (kind === 'finishes') bottomSubline(1500);
        break;
      }

      case 'lineup': {
        topHeadline();
        const count = photos.length;
        // A tall frame gets two shelves, so the products are not specks on one.
        const shelves = tall && count > 2 ? 2 : 1;
        const perShelf = Math.ceil(count / shelves);
        const shelfGap = stageH / shelves;
        const size = Math.min((safe.w / perShelf) * 0.9, shelfGap * 0.62);
        for (let sh = 0; sh < shelves; sh++) {
          layers.push(rect(ctx, 'shelf', { w: safe.w, h: Math.max(4, u * 0.008), x: cx, y: stageTop + shelfGap * (sh + 0.8), fill: roleFill('ink', 0.25), tracks: { scaleX: [kf(100 + sh * 200, 0), kf(700 + sh * 200, 1, 'outExpo')] }, slot: shapeSlot(`shelf${sh + 1}`, shelves > 1 ? `Shelf ${sh + 1}` : 'Shelf', { tint: 'ink' }) }));
        }
        // The light starts on the last to slide in and moves back along the row.
        const settled = 500 + (count - 1) * 220 + 400;
        const products: Layer[] = [];
        photos.forEach((_, i) => {
          const sh = Math.floor(i / perShelf);
          const onShelf = Math.min(perShelf, count - sh * perShelf);
          const shelfY = stageTop + shelfGap * (sh + 0.8);
          const x = cx + (safe.w / perShelf) * ((i % perShelf) - (onShelf - 1) / 2);
          const y = shelfY - size * 0.62;
          const at = 500 + i * 220;
          const photo = photos[i] ?? photos[0];
          const box: Box = photo ? cardProps(photo, size, inputs, u) : { w: size, h: size };
          // The product in the light grows up from its shelf, over the shelf above if there is one (D-181).
          const foot = y + box.h / 2;
          const area: Stage = { cx, cy: (stageTop + foot) / 2, w: safe.w, h: foot - stageTop };
          const peak = boldPeak(area, box, BOLD.fill, 1.2);
          products.push(hero(size, { x, y }, sampled(0, durationMs, 80, (ms) => {
            const arrive = Math.min(1, Math.max(0, (ms - at) / 700));
            const e = 1 - (1 - arrive) ** 3;
            const shown = grownUp({ x: x + (1 - e) * design.w * 0.6, y: y + Math.sin(ms / 900 + i) * u * 0.006 * e, opacity: Math.min(1, arrive * 2) }, turnsAlong(ms, count - 1 - i, count, settled, durationMs), area, box, peak);
            return settleInto(shown, ms, settled);
          }), i));
        });
        layers.push(depthGroup(ctx, 'products', products));
        bottomSubline(1600);
        break;
      }

      case 'compare': {
        // Two photos the size of the frame; the second is uncovered by a sweeping divider.
        const [before, after] = photos;
        if (!before || !after) break;
        const size = Math.max(design.w, design.h);
        layers.push({ id: ctx.id('before'), type: 'image', startMs: 0, endMs: durationMs, tracks: { x: [kf(0, cx)], y: [kf(0, design.h / 2)] }, props: photoProps(before, size) });
        // The divider sweeps across and back once over the scene, easing at each end.
        const progressKeys: Keyframe[] = [];
        for (let ms = 0; ms <= durationMs; ms += 80) {
          progressKeys.push(kf(ms, 0.5 - 0.4 * Math.cos((ms / durationMs) * Math.PI * 2), 'linear'));
        }
        layers.push({
          id: ctx.id('afterMask'), type: 'mask', startMs: 0, endMs: durationMs, anchorX: 0, anchorY: 0,
          tracks: { x: [kf(0, 0)], y: [kf(0, 0)], clipProgress: progressKeys },
          props: { shape: 'rect', w: design.w, h: design.h, clipFrom: 'left' },
          children: [{ id: ctx.id('after'), type: 'image', startMs: 0, endMs: durationMs, tracks: { x: [kf(0, cx)], y: [kf(0, design.h / 2)] }, props: untagged(photoProps(after, size)) }],
        });
        // The handle leads; the divider line moves with it (D-159).
        layers.push(rect(ctx, 'divider', { w: Math.max(4, u * 0.006), h: design.h, x: 0, y: design.h / 2, fill: roleFill('ink'), tracks: { x: progressKeys.map((key) => ({ ...key, v: key.v * design.w })) }, slot: shapeSlot('divider', 'Divider line', { tint: 'ink' }), follows: 'shape:knob' }));
        layers.push(rect(ctx, 'knob', { w: u * 0.07, h: u * 0.07, x: 0, y: design.h / 2, ellipse: true, fill: roleFill('ink'), tracks: { x: progressKeys.map((key) => ({ ...key, v: key.v * design.w })) }, slot: shapeSlot('knob', 'Divider handle', { tint: 'ink' }) }));
        layers.push(placeText(ctx, slot('after'), inputs, { sizePx: u * 0.045, maxWidthPx: u * 0.4, x: safe.x, y: safe.y, anchorX: 0, reveal: LINE(300), pill: { x: u * 0.025, y: u * 0.012, radius: u * 0.02 }, fill: roleFill('onAccent') }).layer);
        layers.push(placeText(ctx, slot('before'), inputs, { sizePx: u * 0.045, maxWidthPx: u * 0.4, x: safe.x + safe.w, y: safe.y, anchorX: 1, reveal: LINE(400), pill: { x: u * 0.025, y: u * 0.012, radius: u * 0.02 }, fill: roleFill('onAccent') }).layer);
        break;
      }

      case 'turntable': {
        topHeadline();
        // As large as the stage allows with the plinth under it (D-181).
        const size = fitted(safe.w * 0.8, stageH * 0.84);
        const y = stageCy - size * 0.05;
        layers.push(rect(ctx, 'plinth', { w: size * 1.1, h: size * 0.2, x: cx, y: y + size * 0.62, ellipse: true, fill: roleFill('ink', 0.12), slot: shapeSlot('plinth', 'Plinth', { tint: 'ink' }) }));
        layers.push(glow(ctx, { x: cx, y }, size * 2, 0.25));
        layers.push(hero(size, { x: cx, y }, sampled(0, durationMs, 60, (ms) => ({
          x: cx,
          y: y + Math.sin(ms / 800) * u * 0.008,
          turnY: Math.sin((ms / durationMs) * Math.PI * 4) * 38,
          opacity: Math.min(1, ms / 500),
        }))));
        bottomSubline(1000);
        break;
      }

      case 'spec':
      case 'price': {
        const side = !tall;
        // Its half of the frame beside the words, or above them, as large as that allows (D-181).
        const size = side ? fitted(safe.w * 0.5, safe.h * 0.92) : fitted(safe.w * 0.84, (floor - safe.y) * 0.54);
        const photoX = side ? safe.x + safe.w * 0.28 : cx;
        const photoY = side ? design.h / 2 : safe.y + size * 0.62;
        layers.push(glow(ctx, { x: photoX, y: photoY }, size * 2, 0.22));
        layers.push(hero(size, { x: photoX, y: photoY }, { x: [kf(0, photoX - u * 0.06), kf(800, photoX, 'outExpo')], opacity: [kf(0, 0), kf(500, 1)] }));
        const colX = side ? safe.x + safe.w * 0.6 : safe.x + safe.w * 0.1;
        let y = side ? design.h / 2 - u * 0.22 : photoY + size * 0.68;
        const headPlaced = placeText(ctx, headline, inputs, { sizePx: u * 0.06, maxWidthPx: side ? safe.w * 0.4 : safe.w * 0.85, x: side ? colX : cx, y, anchorX: side ? 0 : 0.5, reveal: RISE(500) });
        layers.push(headPlaced.layer);
        y += headPlaced.height + u * 0.05;
        if (kind === 'spec') {
          for (let i = 0; i < 3; i++) {
            const at = 1000 + i * 350;
            layers.push(rect(ctx, 'bullet', { w: u * 0.018, h: u * 0.018, x: (side ? colX : cx - u * 0.25) + u * 0.009, y: y + u * 0.022, ellipse: true, fill: roleFill('accent'), tracks: { scaleX: [kf(at, 0), kf(at + 250, 1, 'outBack')], scaleY: [kf(at, 0), kf(at + 250, 1, 'outBack')] }, slot: shapeSlot(`bullet${i + 1}`, `Bullet ${i + 1}`), follows: `text:spec${i + 1}` }));
            layers.push(placeText(ctx, slot(`spec${i + 1}`), inputs, { sizePx: u * 0.038, maxWidthPx: side ? safe.w * 0.36 : u * 0.5, x: (side ? colX : cx - u * 0.25) + u * 0.04, y, anchorX: 0, reveal: { kind: 'kinetic', unit: 'line', motion: 'slideRight', startMs: at, durationMs: 450, staggerMs: 0 } }).layer);
            y += u * 0.075;
          }
        } else {
          const priceX = side ? colX : cx;
          const price = placeText(ctx, slot('price'), inputs, { sizePx: u * 0.13, maxWidthPx: side ? safe.w * 0.4 : safe.w * 0.8, x: priceX, y, anchorX: side ? 0 : 0.5, fill: roleFill('accent'), reveal: { kind: 'kinetic', unit: 'line', motion: 'pop', startMs: 1100, durationMs: 500, staggerMs: 0 } });
          layers.push(price.layer);
          const was = placeText(ctx, slot('was'), inputs, { sizePx: u * 0.05, maxWidthPx: u * 0.4, x: priceX, y: y + price.height + u * 0.01, anchorX: side ? 0 : 0.5, fill: roleFill('inkMuted'), reveal: LINE(1500) });
          layers.push(was.layer);
          layers.push(rect(ctx, 'strike', { w: was.width + u * 0.02, h: Math.max(3, u * 0.006), x: side ? priceX - u * 0.01 : priceX, y: y + price.height + u * 0.01 + was.height * 0.5, anchorX: side ? 0 : 0.5, fill: roleFill('inkMuted'), tracks: { scaleX: [kf(1800, 0), kf(2100, 1)] }, slot: shapeSlot('strike', 'Line through the old price', { tint: 'inkMuted' }), follows: 'text:was' }));
        }
        break;
      }

      case 'detail': {
        // The whole product, then a round lens that drifts over it, magnifying.
        topHeadline();
        const size = fitted(safe.w * 0.84, stageH * 0.92);
        const photo = photos[0];
        if (!photo) break;
        layers.push(hero(size, { x: cx, y: stageCy }, { opacity: [kf(0, 0), kf(600, 1)] }));
        const lens = u * 0.3;
        const zoom = 2.2;
        const path = (ms: number): { x: number; y: number } => {
          const t = Math.max(0, ms - 900) / Math.max(1, durationMs - 900);
          return { x: cx + Math.sin(t * Math.PI * 2) * size * 0.2, y: stageCy + Math.sin(t * Math.PI * 4) * size * 0.14 };
        };
        const lensTracks = sampled(0, durationMs, 80, (ms) => ({ ...path(ms), opacity: Math.min(1, Math.max(0, (ms - 900) / 400)) }));
        const big = photoProps(photo, size * zoom);
        // The window moves with the lens's ring, which is the part (D-159).
        layers.push({
          id: ctx.id('lens'), type: 'mask', startMs: 0, endMs: durationMs, follows: 'shape:lens',
          tracks: lensTracks,
          props: { shape: 'ellipse', w: lens, h: lens },
          children: [{
            id: ctx.id('magnified'), type: 'image', startMs: 0, endMs: durationMs,
            // In the lens's own space, centred on it: the photo is offset the
            // other way, so the lens shows, enlarged, the part it is over.
            tracks: sampled(0, durationMs, 80, (ms) => {
              const at = path(ms);
              return { x: -(at.x - cx) * zoom, y: -(at.y - stageCy) * zoom };
            }),
            props: untagged(big),
          }],
        });
        layers.push(rect(ctx, 'lensRing', { w: lens, h: lens, x: cx, y: stageCy, ellipse: true, fill: roleFill('accent', 0), stroke: { paint: roleFill('ink', 0.9), width: Math.max(3, u * 0.006) }, tracks: lensTracks, slot: shapeSlot('lens', 'Lens', { tint: 'ink' }) }));
        bottomSubline(1300);
        break;
      }
    }

    return layers;
  };

  return defineScene(variant, { textSlots: slots, build });
}

/** Words drawn inside a part: untagged, the part is what is picked and typed into (D-159). */
function inside(layer: Layer): Layer {
  if (layer.type !== 'text') return layer;
  const { slot: _slot, ...props } = layer.props;
  return { ...layer, props };
}
