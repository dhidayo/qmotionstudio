import type { Attachment, AttachmentKind } from './attachmentRules';

/**
 * "Add to a design" (D-244): a file on a message, from the Inbox page or the
 * Inbox over Home, where there is no open design. The person picks one of
 * their recent designs or a new one; the studio opens it and adds the file
 * by the same path as Use in design (D-237).
 *
 * The file is carried across the page change as a note in this tab's
 * session storage: which file (its id, name and checked type) and which
 * design. Never the file itself, and nothing in the address. The studio reads
 * the note once it has opened the design, removes it, and fetches the file
 * by its id with the person's own session, exactly as Use in design does.
 * A note older than a few minutes is ignored, so a file is never added to a
 * design long after the person asked.
 */

export const ADD_TO_DESIGN_LABEL = 'Add to a design';
export const PENDING_KEY = 'ms.addToDesign';
/** How long the note is good for: the studio opens in seconds, not minutes. */
export const PENDING_MAX_AGE_MS = 10 * 60_000;

/** Which design: one of the person's own by id, or a new one of a kind. */
export type DesignTarget =
  | { readonly kind: 'design'; readonly id: string }
  | { readonly kind: 'new'; readonly mode: 'showcase' | 'motionAd' };

export type PendingAttachment = {
  readonly attachment: Pick<Attachment, 'id' | 'name' | 'type'>;
  readonly target: DesignTarget;
  readonly at: number;
};

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function sessionStore(): Store | null {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; }
}

function isMode(mode: unknown): mode is 'showcase' | 'motionAd' {
  return mode === 'showcase' || mode === 'motionAd';
}

/** Ids as the server makes them: letters, digits, dashes and underscores, never a path. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * Which designs can take a file of this kind (the same rules as Use in
 * design): a picture goes in any design; a clip or a sound only in a video.
 */
export function targetTakes(kind: AttachmentKind, mode: 'showcase' | 'motionAd' | null): boolean {
  if (kind === 'image') return true;
  return mode === 'motionAd';
}

/** The kind of new design a file starts: a picture an image, a clip or sound a video. */
export function newModeFor(kind: AttachmentKind): 'showcase' | 'motionAd' {
  return kind === 'image' ? 'showcase' : 'motionAd';
}

/** Where the studio opens for the target. */
export function targetHref(target: DesignTarget): string {
  return target.kind === 'design'
    ? `/studio?project=${encodeURIComponent(target.id)}`
    : `/studio?new=${target.mode === 'motionAd' ? 'video' : 'image'}`;
}

export function savePending(pending: PendingAttachment, store: Store | null = sessionStore()): boolean {
  if (store === null) return false;
  try {
    store.setItem(PENDING_KEY, JSON.stringify(pending));
    return true;
  } catch {
    return false;
  }
}

/**
 * The note, read once and removed, when it is well formed and recent; null
 * otherwise. Anything odd in it (it is only this tab's, but still) is
 * refused rather than repaired.
 */
export function takePending(now: number = Date.now(), store: Store | null = sessionStore()): PendingAttachment | null {
  if (store === null) return null;
  let raw: string | null;
  try {
    raw = store.getItem(PENDING_KEY);
    store.removeItem(PENDING_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingAttachment> | null;
    const a = value?.attachment;
    const t = value?.target;
    if (typeof value?.at !== 'number' || now - value.at > PENDING_MAX_AGE_MS || value.at > now + 60_000) return null;
    if (typeof a?.id !== 'string' || !SAFE_ID.test(a.id) || typeof a.name !== 'string' || typeof a.type !== 'string') return null;
    if (t?.kind === 'design' && typeof t.id === 'string' && t.id !== '') {
      return { attachment: { id: a.id, name: a.name.slice(0, 200), type: a.type }, target: { kind: 'design', id: t.id }, at: value.at };
    }
    if (t?.kind === 'new' && isMode(t.mode)) {
      return { attachment: { id: a.id, name: a.name.slice(0, 200), type: a.type }, target: { kind: 'new', mode: t.mode }, at: value.at };
    }
    return null;
  } catch {
    return null;
  }
}

/** Whether the studio opened the design the note asked for. */
export function openedTarget(target: DesignTarget, project: { readonly id: string; readonly mode: string }): boolean {
  return target.kind === 'design' ? project.id === target.id : project.mode === target.mode;
}

export const NOT_OPENED = 'That design could not be opened, so the file was not added. You can still add it from the Inbox.';
export const WRONG_KIND = 'This design cannot take that kind of file, so it was not added. Video clips and sounds go in video designs.';
