import { createContext, useContext } from 'react';
import { attachmentKind, attachmentUrl, type Attachment, type AttachmentKind } from './attachmentRules';

/**
 * "Use in design" (D-237): a file on a message or a comment goes straight
 * into the design open in the studio, as if the person had added it from
 * their device, instead of Save and then adding it again.
 *
 * The studio provides what it takes (`InDesignProvider`); anywhere else, such
 * as the Inbox page or the Inbox over Home, there is no open design and no
 * provider, so a file has Save and Add to a design, which opens a design in
 * the studio and adds it there by this same path (D-244, addToDesign.ts). This file is all the Inbox and the
 * comments need of it, so neither pulls the studio in.
 */

export type InDesign = {
  /** Whether the open design takes a file of this kind now. */
  readonly accepts: (kind: AttachmentKind) => boolean;
  /** Adds the file to the open design; true once the design holds it. */
  readonly add: (file: File, kind: AttachmentKind) => Promise<boolean>;
};

export const InDesignContext = createContext<InDesign | null>(null);

/** The open design's "Use in design", or null where there is no open design. */
export function useInDesign(): InDesign | null {
  return useContext(InDesignContext);
}

export const IN_DESIGN_LABEL = 'Use in design';
export const IN_DESIGN_ADDED = 'Added to your design.';
export const IN_DESIGN_FAILED = 'That file could not be added. Try saving it and adding it from your device.';

/**
 * Which kinds of file the open design takes, by the same rules as adding
 * them from the device: a picture always, in place of a sample as + Photos
 * does; a video clip and sound only in a video, a clip only where + Video
 * clip is allowed; nothing at all for someone who may only view it.
 */
export function designAccepts(kind: AttachmentKind, design: { readonly video: boolean; readonly customMedia: boolean; readonly viewOnly: boolean }): boolean {
  if (design.viewOnly) return false;
  if (kind === 'image') return true;
  if (kind === 'video') return design.video && design.customMedia;
  return design.video;
}

/**
 * A file on a message or comment, read with the person's own session, as a
 * File the studio's import takes: its name, and the type the server checked
 * from its first bytes. Null when it cannot be read.
 */
export async function attachmentFile(attachment: Attachment, fetchImpl: typeof fetch = fetch): Promise<File | null> {
  try {
    const response = await fetchImpl(attachmentUrl(attachment.id), { credentials: 'same-origin' });
    if (!response.ok) return null;
    const blob = await response.blob();
    const type = attachmentKind(attachment.type) !== null ? attachment.type : blob.type;
    return new File([blob], attachment.name, { type });
  } catch {
    return null;
  }
}
