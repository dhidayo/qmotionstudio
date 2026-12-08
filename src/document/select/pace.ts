import type { Project, Scene } from '@/document/types';
import { totalDurationMs } from './timeline';

/**
 * The pace of a whole video or design (D-183).
 *
 * The owner: "the transitions are too fast … before user understands the
 * element in focus, it goes to another. Can you please add a function to allow
 * user define the speed? Make it clear and make it easy." Three named paces and
 * a fine slider, beside Play. A pace is nothing new in the document: it is
 * every scene's speed (`look.speed`, which the Motion tab's Speed slider sets
 * for one scene), so it is saved, reopened, undone and exported as speed always
 * has been, and the two controls can never disagree.
 *
 * Steady is the designs as made (1×): each photo in focus for about two
 * seconds (D-183's 2.6s turn). Calm is 1.4× slower, Lively 1.4× faster — far
 * enough apart to feel different, near enough that Calm does not drag and
 * Lively does not flicker (a 2.6s turn is 3.7s at Calm and 1.9s at Lively).
 */

export type PaceId = 'calm' | 'steady' | 'lively';

export type Pace = {
  readonly id: PaceId;
  readonly name: string;
  /** What it feels like, in a few plain words. */
  readonly note: string;
  /** The speed every scene plays at: 1 is the design as made. */
  readonly speed: number;
};

export const PACES: readonly Pace[] = [
  { id: 'calm', name: 'Calm', note: 'Each photo lingers', speed: 0.7 },
  { id: 'steady', name: 'Steady', note: 'Balanced; the default', speed: 1 },
  { id: 'lively', name: 'Lively', note: 'Quicker, more energy', speed: 1.4 },
];

/** The fine slider's reach: the Motion tab's Speed slider's. */
export const PACE_RANGE = { min: 0.25, max: 3, step: 0.05 } as const;

export type PaceReading =
  | { readonly kind: 'preset'; readonly pace: Pace; readonly speed: number }
  | { readonly kind: 'custom'; readonly speed: number }
  /** Scenes at different speeds: choosing a pace sets them all. */
  | { readonly kind: 'mixed' };

const speedOf = (scene: Scene): number => scene.inputs.look.speed || 1;
const same = (a: number, b: number): boolean => Math.abs(a - b) < 0.005;

export function readPace(scenes: readonly Scene[]): PaceReading {
  const first = scenes[0];
  if (!first) return { kind: 'preset', pace: PACES[1] as Pace, speed: 1 };
  const speed = speedOf(first);
  if (scenes.some((scene) => !same(speedOf(scene), speed))) return { kind: 'mixed' };
  const pace = PACES.find((p) => same(p.speed, speed));
  return pace ? { kind: 'preset', pace, speed } : { kind: 'custom', speed };
}

/** "Steady", "Custom" or "Mixed": what the button beside Play says after "Pace:". */
export function paceName(reading: PaceReading): string {
  return reading.kind === 'preset' ? reading.pace.name : reading.kind === 'custom' ? 'Custom' : 'Mixed';
}

/** One speed every scene shares, or null where they differ. */
export function filmSpeed(scenes: readonly Scene[]): number | null {
  const reading = readPace(scenes);
  return reading.kind === 'mixed' ? null : reading.speed;
}

/** How long the project plays with every scene at `speed`. */
export function lengthAtSpeed(project: Project, speed: number): number {
  const scenes = project.scenes.map((scene) => ({ ...scene, inputs: { ...scene.inputs, look: { ...scene.inputs.look, speed } } }));
  return totalDurationMs({ ...project, scenes });
}

/** "22s", "9.5s", "30.4s": a length to read at a glance, never rounded down onto a limit. */
export function playsFor(ms: number): string {
  return `${(Math.ceil(ms / 100) / 10).toFixed(1).replace(/\.0$/, '')}s`;
}
