import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '@/App';
import { loadFonts } from '@/fonts/registry';
import { loadSavedFonts } from '@/fonts/userFonts';
import { registerOfflineSupport } from '@/pwa';
import { CrashBoundary } from '@/ui/shell/Boundaries';
import { preloadLayout } from '@/ui/shell/layouts';
import { watchKeyboardInset } from '@/ui/shell/keyboardInset';
import { BRAND } from '@/brand';

/**
 * The studio: what `src/main.tsx` was before the landing page (D-175), now a
 * chunk of its own, so the landing page is drawn without downloading it.
 * Opened by `src/main.tsx` on `/studio`, and by the landing page's Open
 * Studio, which has usually fetched it already while the page sat idle.
 */
export function bootStudio(host: HTMLElement): void {
  // Each page has a title of its own (WCAG 2.4.2, D-194); the landing page keeps the page's.
  document.title = `Studio | ${BRAND.name}`;
  const root = createRoot(host);

  /*
   * This device's layout, downloading while the fonts do rather than after
   * them (D-173). The page names it too, as a `modulepreload` (vite.config.ts);
   * this is for a browser that does not. A failed download is said by the
   * layout's boundary when the editor draws (src/App.tsx), so not here.
   */
  preloadLayout().catch(() => undefined);

  // Windows and sheets stand above the on-screen keyboard while something is typed (D-193).
  watchKeyboardInset();

  /**
   * §3E: fonts resolve before the first frame is drawn.
   *
   * The editor mounts only once the faces are usable, so the artboard never
   * renders a frame in a fallback face. That is a correctness rule, not a
   * cosmetic one — text measurements are cached, and a run measured against the
   * wrong face stays wrong for the life of the cache.
   *
   * The export worker loads its own copies at M4: faces added to the document's
   * FontFaceSet are not visible inside a worker.
   */
  loadFonts(document.fonts)
    // Then the person's own uploaded fonts (D-144), before any text is measured.
    .then(() => loadSavedFonts(document.fonts))
    .then(() => {
      root.render(
        <StrictMode>
          {/* An error while drawing says so and offers a reload, never a blank page (D-171). */}
          <CrashBoundary>
            <App />
          </CrashBoundary>
        </StrictMode>,
      );
      registerOfflineSupport();
    })
    .catch((error: unknown) => {
      // §16: never swallow an error. A failed font load means every frame after
      // it would be silently wrong, so it is worth stopping for.
      console.error(`${BRAND.name}: fonts failed to load.`, error);
      host.innerHTML =
        '<div style="display:grid;place-items:center;height:100%;font:14px ui-sans-serif,system-ui,sans-serif;color:#6b6b76;text-align:center;padding:24px">' +
        '<div><strong style="display:block;margin-bottom:6px;color:#17171b">Fonts failed to load</strong>' +
        'The editor needs its typefaces before it can render accurately.<br>Check your connection and reload.</div></div>';
    });
}
