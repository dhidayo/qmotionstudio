import { BRAND } from '@/brand';
import { isChunkLoadError } from '@/ui/shell/failures';
import { reloadForMissingFile } from '@/update/updates';

/**
 * A page whose code did not download says so, with Reload (D-171, D-175),
 * a way back to Home beside it, and plainly when the device is offline (D-231).
 *
 * Plain DOM rather than React: React is in the chunk that did not arrive.
 * Chrome remembers a module that failed and fails every later import of it,
 * so only a reload asks the network again.
 */
export function pageDidNotLoad(host: HTMLElement, page: 'landing' | 'studio' | 'legal', error: unknown): void {
  console.error(`${BRAND.name}: the ${page === 'studio' ? 'studio' : 'page'} did not load.`, error);
  // A file an update removed (D-205): one reload fetches the new version's. The words below are shown meanwhile,
  // and stay if the reload is refused as a loop.
  if (isChunkLoadError(error)) reloadForMissingFile();
  const box = document.createElement('div');
  box.className = 'grid h-full place-items-center p-6 text-center';
  box.setAttribute('role', 'alert');
  box.dataset['pageFailed'] = page;
  const inner = document.createElement('div');
  const title = document.createElement('strong');
  title.className = 'font-headline mb-1.5 block text-[16px] text-ink';
  const line = document.createElement('p');
  line.className = 'm-0 mb-4 text-[14px] text-ink-muted';
  // Said plainly when the device is offline (D-231), and said again when the connection changes.
  const say = (): void => {
    const words = failedWords(page, typeof navigator !== 'undefined' && !navigator.onLine);
    title.textContent = words.title;
    line.textContent = words.line;
    box.dataset['offline'] = String(words.offline);
  };
  say();
  window.addEventListener('online', say);
  window.addEventListener('offline', say);
  const actions = document.createElement('div');
  actions.className = 'flex flex-wrap items-center justify-center gap-2';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ui-btn ui-btn--primary';
  button.textContent = 'Reload';
  button.addEventListener('click', () => { location.reload(); });
  // The way back to Home beside Reload (D-231): Home works signed in or out.
  const home = document.createElement('a');
  home.href = '/home';
  home.className = 'ui-btn ui-btn--secondary no-underline';
  home.textContent = 'Go to Home';
  home.dataset['pageFailedHome'] = '';
  actions.append(button, home);
  inner.append(title, line, actions);
  box.append(inner);
  host.replaceChildren(box);
}

/** What the screen says, offline or not (D-231). Pure, so it is tested without a browser. */
export function failedWords(page: 'landing' | 'studio' | 'legal', offline: boolean): { title: string; line: string; offline: boolean } {
  if (offline) {
    return {
      title: 'You are offline',
      line: page === 'studio'
        ? 'This device has no internet connection, so the studio could not finish loading. Connect, then press Reload.'
        : 'This device has no internet connection, so the page could not finish loading. Connect, then press Reload.',
      offline: true,
    };
  }
  return {
    title: page === 'studio' ? 'The studio did not load' : 'This page did not load',
    line: 'Part of it did not download. Reload to try again.',
    offline: false,
  };
}
