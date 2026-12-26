import { colorFill, type Aspect, type Size, type TextProps } from '@/core/types';
import type { Project, SubtitleLine, Subtitles } from '@/document/types';
import { DEFAULT_SAFE_INSET } from '@/core/math/aspect';
import { fontString } from '@/fonts/registry';
import { readSubtitles, subtitleAt } from '@/subtitles/lines';
import { bigGroupAt, bigGroups, highlightColour, timedWords, wordIndexAt } from '@/subtitles/words';
import { drawText } from './layers/text';
import type { DrawContext } from './drawContext';

/**
 * Subtitles over the frame (D-239), drawn after the layers and before the
 * watermark, by the one renderer the preview and the export share: what the
 * person sees is what the video file has.
 *
 * They are not a layer the person moves. Their look is fixed for reading:
 * white words on a dark box, or with a dark outline, whatever the design's
 * colours, in the brand's body font, inside the shape's safe area. On a tall
 * frame they end three quarters of the way down, where short-video apps put
 * their own captions: clear of the buttons and names those apps lay over the
 * bottom of a video, and of most designs' lower-third headlines.
 *
 * Two looks follow the speaking (D-243). "Word by word" shows the line with
 * the word being said in the brand's accent (or a strong yellow when the
 * accent would not read). "Big words" shows one to three words at a time,
 * large and in capitals, the one being said lit the same way. Both are a
 * function of the time alone, so the frame the export writes at a moment is
 * the frame the preview showed there.
 */

const SIZE = { small: 0.042, medium: 0.05, large: 0.06 } as const;
const BIG_SIZE = { small: 0.075, medium: 0.09, large: 0.11 } as const;
const BOX = 'rgba(0,0,0,0.74)';

/** Read once per subtitles object: the renderer runs every frame, and a design is not changed between them. */
const read = new WeakMap<object, Subtitles | null>();
function subtitlesOf(project: Project): Subtitles | null {
  const raw = project.subtitles;
  if (raw === undefined || project.mode !== 'motionAd') return null;
  const hit = read.get(raw);
  if (hit !== undefined) return hit;
  const clean = readSubtitles(project);
  read.set(raw, clean);
  return clean;
}

/** Where the words may go: the safe area, and on a tall frame clear of an app's own buttons at the bottom. */
export function subtitleArea(aspect: Aspect, design: Size, place: Subtitles['place']): { readonly centreX: number; readonly edgeY: number; readonly width: number; readonly fromBottom: boolean } {
  const inset = Math.min(design.w, design.h) * DEFAULT_SAFE_INSET;
  const tall = aspect === '9:16';
  const wide = aspect === '16:9' || aspect === '4:3';
  const width = (design.w - inset * 2) * (wide ? 0.76 : 0.9);
  const fromBottom = place === 'bottom';
  const edgeY = fromBottom
    ? (tall ? design.h * 0.75 : design.h - inset * 1.6)
    : (tall ? design.h * 0.12 : inset * 1.6);
  return { centreX: design.w / 2, edgeY, width, fromBottom };
}

/**
 * Draws the line on screen at `timeMs`, if there is one. `dc` is in the
 * design's own units. `still` is the studio preview under reduced motion:
 * Big words then shows the whole line, lit word by word, instead of
 * flashing a few words at a time.
 */
export function drawSubtitles(dc: DrawContext, project: Project, design: Size, timeMs: number, still = false): void {
  const subtitles = subtitlesOf(project);
  if (subtitles === null || !subtitles.shown) return;
  const line = subtitleAt(subtitles, timeMs);
  if (line === null) return;
  if (subtitles.look === 'words' || subtitles.look === 'big') {
    drawSpoken(dc, project, subtitles, line, design, timeMs, subtitles.look === 'big' && !still);
    return;
  }

  const unit = Math.min(design.w, design.h);
  const fontSizePx = unit * SIZE[subtitles.size];
  const area = subtitleArea(project.aspect, design, subtitles.place);
  const box = subtitles.look === 'box';
  const base: TextProps = {
    text: line.text,
    fontId: project.brand.fontBody,
    fontSizePx,
    weight: 700,
    letterSpacingPct: 0,
    lineHeight: 1.22,
    align: 'center',
    fill: colorFill('#ffffff'),
    maxWidthPx: area.width,
    reveal: { kind: 'none' },
    ...(box
      ? { pill: { paint: colorFill(BOX), paddingX: fontSizePx * 0.45, paddingY: fontSizePx * 0.2, radius: fontSizePx * 0.22 } }
      : {
        outline: { paint: colorFill('#000000'), width: Math.max(1, fontSizePx * 0.14) },
        shadow: { blur: fontSizePx * 0.25, offsetX: 0, offsetY: fontSizePx * 0.05, paint: colorFill('rgba(0,0,0,0.6)') },
      }),
  };

  // Laid out at the area's width, then drawn at the width it came to, so the box fits the words, not the frame.
  const run = dc.measurer.measure({
    text: line.text,
    font: fontString(base.fontId, fontSizePx, base.weight),
    fontSizePx,
    letterSpacingPx: 0,
    lineHeight: base.lineHeight,
    align: 'center',
    maxWidthPx: area.width,
  });
  const width = Math.min(area.width, Math.ceil(run.width) + 2);
  const pad = box ? fontSizePx * 0.2 : 0;
  const y = area.fromBottom ? area.edgeY - run.height - pad : area.edgeY + pad;
  drawText(dc, { ...base, maxWidthPx: width }, area.centreX - width / 2, y, 0, 0);
}

/** What a moving look draws at a moment: the words on screen, and which of them is lit (-1 for none). */
export function spokenAt(line: SubtitleLine, timeMs: number, big: boolean): { readonly words: readonly string[]; readonly lit: number } {
  const words = timedWords(line);
  const index = wordIndexAt(words, timeMs);
  if (!big) return { words: words.map((word) => word.text), lit: index };
  const group = bigGroupAt(bigGroups(words), index);
  if (group === null) return { words: [], lit: -1 };
  return { words: words.slice(group.from, group.to + 1).map((word) => word.text), lit: index >= group.from && index <= group.to ? index - group.from : -1 };
}

/** "Word by word" and "Big words" (D-243): white words with a dark outline, the one being said lit. */
function drawSpoken(dc: DrawContext, project: Project, subtitles: Subtitles, line: SubtitleLine, design: Size, timeMs: number, big: boolean): void {
  const spoken = spokenAt(line, timeMs, big);
  if (spoken.words.length === 0) return;
  const words = big ? spoken.words.map((word) => word.toLocaleUpperCase(subtitles.language)) : spoken.words;
  const text = words.join(' ');

  const unit = Math.min(design.w, design.h);
  const fontSizePx = unit * (big ? BIG_SIZE : SIZE)[subtitles.size];
  const area = subtitleArea(project.aspect, design, subtitles.place);
  const lit = highlightColour(project.brand.palette.accent);
  const base: TextProps = {
    text,
    fontId: project.brand.fontBody,
    fontSizePx,
    weight: 700,
    letterSpacingPct: 0,
    lineHeight: big ? 1.08 : 1.22,
    align: 'left',
    fill: colorFill('#ffffff'),
    maxWidthPx: null,
    reveal: { kind: 'none' },
    outline: { paint: colorFill('#000000'), width: Math.max(1, fontSizePx * (big ? 0.16 : 0.14)) },
    shadow: { blur: fontSizePx * 0.25, offsetX: 0, offsetY: fontSizePx * 0.05, paint: colorFill('rgba(0,0,0,0.6)') },
  };

  // The whole run laid out once, centred and wrapped, then each word drawn where it fell, in its own colour.
  const run = dc.measurer.measure({
    text,
    font: fontString(base.fontId, fontSizePx, base.weight),
    fontSizePx,
    letterSpacingPx: 0,
    lineHeight: base.lineHeight,
    align: 'center',
    maxWidthPx: area.width,
  });
  const top = area.fromBottom ? area.edgeY - run.height : area.edgeY;
  let index = 0;
  for (const row of run.lines) {
    const left = area.centreX - row.width / 2;
    for (const word of row.words) {
      const fill = index === spoken.lit ? colorFill(lit) : base.fill;
      drawText(dc, { ...base, text: word.text, fill }, left + word.x, top + row.y, 0, 0);
      index++;
    }
  }
}
