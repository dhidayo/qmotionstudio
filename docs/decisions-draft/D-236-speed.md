## D-236 — page-load speed: measured on a phone, and the largest problems fixed

The owner asked on 24 December 2026 for a measured check of how the app loads for a person on an ordinary phone, the biggest problems fixed, and before-and-after numbers. The visual design is unchanged.

**How it was measured.** A production build served by `vite preview` (with compression, as in production), with the local accounts Worker behind `/api`. Lighthouse 12, mobile settings (simulated slow 4G and a four-times slower processor), a fresh browser profile for each run, the median of three runs. Pages: the landing page, Pricing, Home, the library (`/designs`) and the studio, each with the first-visit choices already made (the quick start finished, both workspaces open), signed out.

A first set of numbers was thrown away: without a server behind the preview, the session check got a web page instead of an answer, treated it as a security check (D-209) and reloaded every page once. That cannot happen in production; it only made the first numbers wrong.

**What was found.**
- The library and Home drew placeholders first, then read this device's designs from its own storage and drew again. With no designs yet, the page shrank and the footer leapt up from below the screen: a layout-shift score of 0.21 on the library (0.1 is the "good" limit).
- The landing page's largest picture, the hero's tall still, was only asked for once the page's script had run and drawn it.
- The hero's moving picture and the studio download started while the first screen was still rising into place, so their start-up work competed with it.

**What changed.**
- Home and the library read this device's designs beside their own code, before they first draw (`src/home/deviceRead.ts`, started by `src/landing/boot.tsx`, waited for at most 0.6 seconds). The first picture is the final one, so nothing jumps. If the read is slow or the person signs in meanwhile, the page reads again itself, as before. Designs from the account and the team still fill in after, as before.
- The landing page fetches the hero's two stills at once, beside the code (`hero-preload`, written by the build from `src/landing/heroPosters.ts` and applied by `public/route-boot.js` only at `/`, never on the site's other pages or Home).
- Work the landing page can do without (the moving hero, fetching the studio) now also waits until the first screen has finished rising into place (`whenSettled` in `src/landing/enter.ts`). The moving picture starts well under a second later than before; the stills show meanwhile.

**Before and after** (Lighthouse mobile, median of three; the machine was shared with other work, so blocking time varies a lot between runs):

| Page | Score | Largest paint | Blocking time | Layout shift |
|---|---|---|---|---|
| Landing | 49 → 54 | 5.3 s → 5.9 s | 9,576 ms → 1,225 ms | 0 → 0 |
| Pricing | 80 → 94 | 2.8 s → 2.7 s | 577 ms → 128 ms | 0 → 0 |
| Home | 82 → 88 | 3.4 s → 3.4 s | 361 ms → 186 ms | 0 → 0 |
| Library | 52 → 85 | 3.5 s → 3.5 s | 1,512 ms → 243 ms | 0.212 → 0 |
| Studio | 55 → 58 | 4.5 s → 4.4 s | 1,240 ms → 990 ms | 0 → 0 |

Pricing and the studio were not changed; their differences are run-to-run variation. The studio opens a random design, so how much it downloads varies with the design.

**Considered and not done.**
- The landing page's largest-paint figure. The hero rises into view with a fade; the browser counts its picture as painted only at the first repaint after the fade ends, so the figure follows the animation, not when the picture is actually seen. Shortening or removing the entrance would change the design.
- Making the moving hero cheaper. Its own work measures about 1–3 ms a frame even on a slowed processor; most of the remaining blocking time in the test is the test browser drawing the canvas without a graphics chip, which phones have. Public speed tests run the same way, so the landing page will still score lower there than it feels. Whether the moving hero is worth that is the owner's call.
- Splitting the studio's first load further. Its long tasks are React setting up the editor; splitting it is a larger piece of work with a risk to behaviour.
- Trimming the offline copy (about 7 MB). It is downloaded only once the studio is idle (D-112), so it does not slow the first load; the admin-only parts are about 100 KB of it.
