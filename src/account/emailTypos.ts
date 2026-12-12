/**
 * A likely typo in an email address's domain (D-205).
 *
 * Someone invited to a team typed "gmai.com", and the code never arrived.
 * Before a code is sent, an address whose domain is one or two keystrokes
 * away from a common provider's is offered back corrected ("Did you mean
 * name@gmail.com?"), with the choice to keep it as typed: plenty of real
 * domains are close to a common one, so it is only ever a question.
 *
 * Pure, so it is tested on its own (emailTypos.test.ts).
 */

/** The providers most people use, in the order a tie is settled: the commonest first. */
export const COMMON_DOMAINS: readonly string[] = [
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'hotmail.com',
  'hotmail.co.uk',
  'outlook.com',
  'live.com',
  'icloud.com',
  'aol.com',
  'protonmail.com',
  'proton.me',
];

/**
 * The edit distance between two strings, counting a swap of two letters
 * side by side as one edit ("gmial" for "gmail"), as people mistype.
 * Optimal string alignment distance.
 */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  // Three rows are all the swap needs: two back, one back, and this one.
  let before: number[] = [];
  let previous: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const current: number[] = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, (before[j - 2] ?? 0) + 1);
      }
      current.push(best);
    }
    before = previous;
    previous = current;
  }
  return previous[b.length] ?? 0;
}

/** How far a typed domain may be from a common one: one edit for the short names, two for the longer. */
function allowance(domain: string): number {
  return domain.length <= 8 ? 1 : 2;
}

/**
 * The address as it was probably meant, or null when it looks right (or is
 * nowhere near a common provider). Only the domain is ever changed; the part
 * before the @ stays exactly as typed.
 */
export function suggestEmail(address: string): string | null {
  const trimmed = address.trim();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0 || at === trimmed.length - 1) return null;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1).toLowerCase();
  if (COMMON_DOMAINS.includes(domain)) return null;
  let best: { domain: string; distance: number } | null = null;
  for (const common of COMMON_DOMAINS) {
    const distance = editDistance(domain, common);
    if (distance === 0 || distance > allowance(common)) continue;
    if (best === null || distance < best.distance) best = { domain: common, distance };
  }
  return best === null ? null : `${local}@${best.domain}`;
}
