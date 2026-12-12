/**
 * How a person is shown (D-204): the first name on the profile button, and
 * the default avatar of initials on a calm colour until they upload a
 * picture. Plain functions, so the header, the studio, the team console and
 * the comments all say the same.
 */

/** The first word of the account's name, or '' when there is no name: then only the avatar shows. */
export function firstName(name: string): string {
  const [first = ''] = name.trim().split(/\s+/u);
  return first;
}

function firstLetter(word: string): string {
  // By code point, so a name that starts with an accented letter or an emoji is not cut in half.
  const [letter = ''] = Array.from(word.replace(/^[^\p{L}\p{N}]+/u, ''));
  return letter.toLocaleUpperCase('en-GB');
}

/**
 * Up to two letters: the first and last names' first letters ("Ada
 * Lovelace" is AL), one for a single name, or the email address's first
 * letter when there is no name at all.
 */
export function initials(name: string, email: string): string {
  const words = name.trim().split(/\s+/u).filter((word) => firstLetter(word) !== '');
  if (words.length >= 2) return `${firstLetter(words[0] ?? '')}${firstLetter(words[words.length - 1] ?? '')}`;
  if (words.length === 1) return firstLetter(words[0] ?? '');
  return firstLetter(email);
}

/**
 * Calm colours, each dark enough for white initials to read at 4.5:1 or
 * better in either theme (WCAG 1.4.3).
 */
export const AVATAR_COLOURS: readonly string[] = [
  '#3d5a80', // slate blue
  '#5b4b8a', // muted violet
  '#2f6b5e', // deep teal
  '#7a4f3a', // clay brown
  '#8a4a68', // plum
  '#4d6630', // olive
  '#46607a', // steel
  '#6b5626', // ochre
];

/** The same colour for the same account everywhere, from its id (FNV-1a). */
export function avatarColour(id: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return AVATAR_COLOURS[hash % AVATAR_COLOURS.length] ?? '#46607a';
}
