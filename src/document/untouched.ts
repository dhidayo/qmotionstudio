import type { Project } from './types';
import { isDefaultName } from './designName';

/**
 * A new design nobody has touched yet (D-234).
 *
 * "Whenever you are on design and you click on Home, it always create a new
 * design on the dashboard. That continues to create empty design that is not
 * needed." A new design used to be written to this device the moment it
 * opened, so every New image, New video or first visit left one behind.
 *
 * Now the design a new start opens on is remembered here, with its content,
 * and nothing writes it until that content changes: autosave, Home, switching
 * designs and reloading all pass it by (src/persist/db.ts). The first real
 * change — a photo, a word, a colour, the name, the frame — makes it a design
 * like any other, saved from then on.
 *
 * One design at a time, in memory only: an untouched design that is closed
 * or reloaded is simply gone, which is the point.
 */

/** JSON with keys in a fixed order, so two equal documents compare equal however they were built. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (inner === null || typeof inner !== 'object' || Array.isArray(inner)) return inner;
    const record = inner as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
  });
}

/**
 * A project's content without what differs between two copies of the same
 * starting design: the ids, the times, and the name it was given when it
 * started ("Story, 19 Dec", D-219), which differs from day to day. A name the
 * person typed is content.
 */
export function content(project: Project): string {
  const { id: _id, createdAt, updatedAt: _updated, ...rest } = project;
  const name = isDefaultName(rest.name, createdAt) ? '' : rest.name;
  return canonical({ ...rest, name, scenes: rest.scenes.map(({ id: _scene, ...scene }) => scene) });
}

export function sameContent(a: Project, b: Project): boolean {
  return content(a) === content(b);
}

let untouched: { readonly id: string; readonly fingerprint: string } | null = null;

/** The design just opened by a new start; nothing saves it until it changes. */
export function markUntouched(project: Project): void {
  untouched = { id: project.id, fingerprint: content(project) };
}

/** Forgets the mark (tests, and a design that is to be kept as it is). */
export function clearUntouched(): void {
  untouched = null;
}

/**
 * Whether this is the new design still exactly as it opened. One way: the
 * first change clears the mark for good, so an undo back to the start is
 * still saved, and every later call costs nothing.
 */
export function isUntouchedNew(project: Project): boolean {
  if (untouched === null || untouched.id !== project.id) return false;
  if (content(project) === untouched.fingerprint) return true;
  untouched = null;
  return false;
}
