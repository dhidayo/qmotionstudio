import { bodyParts } from '../cloud/teamDesigns';

/**
 * Typing a mention (D-206), as the comments' box does (D-202): "@Grace
 * Example" in the box, `<@id>` in what is sent. Pure, so it is tested
 * without a page. The comments' panel keeps its own copy for now; the two
 * can share this one later.
 */

export type MentionPerson = { readonly id: string; readonly name: string; readonly email: string };

export const labelOf = (person: MentionPerson): string => (person.name !== '' ? person.name : person.email);

/** The text before the caret ends in "@query": where the @ is, and the words after it. */
export function mentionQuery(text: string, caret: number): { readonly start: number; readonly query: string } | null {
  const match = /(^|\s)@([^\s@<>]{0,40})$/.exec(text.slice(0, caret));
  if (match === null) return null;
  return { start: caret - (match[2]?.length ?? 0) - 1, query: match[2] ?? '' };
}

/** Each "@Name" picked from the list becomes `<@id>`; the longest names first, so one name inside another is safe. */
export function encodeMentions(text: string, picked: ReadonlyMap<string, MentionPerson>): string {
  let out = text;
  for (const [label, person] of [...picked].sort((a, b) => b[0].length - a[0].length)) {
    out = out.split(`@${label}`).join(`<@${person.id}>`);
  }
  return out;
}

/** A stored body as the box shows it: each mention as "@Name", and who was picked. */
export function decodeMentions(body: string, people: readonly MentionPerson[]): { readonly text: string; readonly picked: Map<string, MentionPerson> } {
  const byId = new Map(people.map((p) => [p.id, p]));
  const picked = new Map<string, MentionPerson>();
  const text = bodyParts(body).map((part) => {
    if (part.kind === 'text') return part.text;
    const person = byId.get(part.id);
    if (person === undefined) return '@someone';
    picked.set(labelOf(person), person);
    return `@${labelOf(person)}`;
  }).join('');
  return { text, picked };
}
