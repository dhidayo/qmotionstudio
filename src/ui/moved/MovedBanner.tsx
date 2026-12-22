import { BRAND } from '@/brand';
import './moved.css';

/** Where the product lives now (D-233). This branch only ever serves the old address. */
const NEW_URL = 'https://stovida.com/';
const NEW_HOST = 'stovida.com';

/**
 * The "has moved" notice (D-233). This site stays at its old address for 90 days
 * after the live release, frozen as it was, so people can take their designs
 * across: designs live in this browser, under this address, and only a design
 * file carries one to the new address.
 *
 * Always shown, and never dismissed: remembering a dismissal would need new
 * browser storage, which the cookie policy would have to list.
 *
 * `compact` is the phone studio's shorter wording, under its top bar; `page`
 * is the landing and legal pages, where it is the first thing under the notch.
 */
export function MovedBanner({ compact = false, page = false }: { compact?: boolean; page?: boolean }): React.JSX.Element {
  return (
    <aside className={page ? 'moved moved--page' : 'moved'} aria-label={`${BRAND.name} has moved`} data-moved>
      <p className="moved-text">
        <strong>{BRAND.name} has moved to {NEW_HOST}.</strong>{' '}
        {compact
          ? <>Save each design with &ldquo;Save project file&rdquo; in the menu, then open it there.</>
          : <>To bring a design with you, save it with &ldquo;Save project file&rdquo; in the studio&rsquo;s menu, then open it at {NEW_HOST} with &ldquo;Open project file&rdquo;.</>}
      </p>
      <a className="moved-link" href={NEW_URL}>Go to {NEW_HOST}</a>
    </aside>
  );
}
