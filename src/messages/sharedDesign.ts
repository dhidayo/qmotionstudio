import { parseDesignLink } from '../cloud/teamDesigns';
import { linkPieces, type TextPiece } from './rules';

/**
 * A shared design in a message (D-208): a link to one of the team's designs
 * in this app (`/studio?design=<owner>.<project>`, D-202's `designLink`) is
 * drawn as a card with the accent's outline, so it stands out from the
 * words around it. Only a link to this site counts; any other address stays
 * a plain link. Pure and free of the DOM.
 */

export type SharedDesignRef = { readonly ownerId: string; readonly projectId: string; readonly href: string };

/** The design a link names, if it is a design link on `origin`; null otherwise. */
export function sharedDesignOf(href: string, origin: string): SharedDesignRef | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.origin !== origin || url.pathname.replace(/\/+$/, '') !== '/studio') return null;
  const design = parseDesignLink(url.search);
  return design === null ? null : { ownerId: design.ownerId, projectId: design.projectId, href: url.toString() };
}

/**
 * A message's text cut into words and plain links, with its design links
 * taken out as cards: each design once, in the order written. What is left
 * of the words is trimmed at the ends of the cut, so a message that is only
 * a link has no words.
 */
export function splitSharedDesigns(text: string, origin: string): { readonly pieces: TextPiece[]; readonly designs: SharedDesignRef[] } {
  const pieces: TextPiece[] = [];
  const designs: SharedDesignRef[] = [];
  for (const piece of linkPieces(text)) {
    const design = piece.kind === 'link' ? sharedDesignOf(piece.href, origin) : null;
    if (design === null) { pieces.push(piece); continue; }
    if (!designs.some((d) => d.ownerId === design.ownerId && d.projectId === design.projectId)) designs.push(design);
  }
  return { pieces, designs };
}

/** "Café menu board, shared by Ada Example", or plain words when the design is not (or no longer) on the team's list. */
export function sharedDesignWords(name: string | null, sharer: string | null): { readonly title: string; readonly detail: string } {
  if (name === null) return { title: 'A team design', detail: 'Open it to see it in the studio' };
  return { title: name, detail: sharer === null || sharer === '' ? 'Shared with the team' : `Shared by ${sharer}` };
}
