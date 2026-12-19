/**
 * "edited 2 h ago": a short, plain time for a card (D-216). Pure, with the
 * clock passed in. Past a week it is the date ("12 Dec", with the year when
 * it is not this year's).
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function ago(at: number, now: number): string {
  const gap = Math.max(0, now - at);
  if (gap < MINUTE) return 'just now';
  if (gap < HOUR) return `${String(Math.floor(gap / MINUTE))} min ago`;
  if (gap < DAY) return `${String(Math.floor(gap / HOUR))} h ago`;
  const days = Math.floor(gap / DAY);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${String(days)} days ago`;
  const date = new Date(at);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}
