# Rename checklist

What to do when the product's name or .com domain changes (D-197). Work through it in order.

## Where the rename to Stovida stands (D-198)

Done, on the `rename-stovida` branch:

- The code: `src/brand.ts` says Stovida (name, short name, watermark "Made with Stovida", file stem `stovida-`, pronunciation and tagline). The project file is `.stovida` and the brand kit file `.stovidakit`, each with a new format id; `.qmotion`, `.qbrand` and the old ids still open (`FORMERLY` in `src/brand.ts`). The guard test now also fails if the former name comes back.
- The loading test card's "MOTION STUDIO" now draws the name.
- The landing page says how to say the name: "Stovida (sto-VEE-da): stories, brought to life."
- The logo: the ribbon S with a play button (`brand/stovida-logo.svg`, app icon `brand/stovida-icon.svg`) and the small play-frame mark (`brand/stovida-mark.svg`, copied to `public/favicon.svg`), with the icons made from them. The interim S and the Q are kept to go back to (step 2).
- Legal: the pages read well with the new name. No company details were invented.

Still to do:

- **The domain.** stovida.com is not connected yet, so `siteUrl` and `domain` stay `qmotionstudio.pages.dev`. When it is: step 4 (Cloudflare Pages, Access, Turnstile), then change `siteUrl` and `domain` in `src/brand.ts`, then step 5 (`APP_URL`, `PASSKEY_RP_ID`, Google OAuth).
- **Accounts on `accounts-prep`.** `EMAIL_FROM` in `wrangler.jsonc` (for example `Stovida <sign-in@stovida.com>`, once Resend has verified the domain), and the name in `server/auth.ts`, `server/email/templates.ts`, `server/orders/emails.ts` and `server/plans/emails.ts`: point them at `src/brand.ts` when the branch takes this change (step 5).
- **Social handles.** Register them, then fill in `BRAND.social` (step 6).
- **The mark.** The owner approves the S or supplies a final one (step 2).

Run `npm run rename:check` first and last. It prints every place the name, the domain and the project file extension come from, and fails if any of them is written outside `src/brand.ts`.

## 1. The code (one file)

Edit `src/brand.ts`:

- `name`: the new product name. Page titles, the header, the boot screen, the landing page, the footer, the legal pages, error messages, the PWA manifest's `name`, the legal trading name and the export watermark all follow it.
- `shortName`: the name under the installed app's icon. Keep it to about 12 characters.
- `watermark`: follows `name` by itself ("Made with …"). Change it only if the line should say something else.
- `fileStem`: the file name used when an untitled design is exported (`stovida-1280x720.jpg`). Optional.
- `pronunciation` and `tagline`: the line on the landing page that says how to say the name and what it means.
- `FORMERLY`: the outgoing name and short name, so the guard test fails if they creep back.
- `siteUrl` and `domain`: the new address, for example `https://example.com` and `example.com`.
- `supportEmail`: the real address, with `isPlaceholder: false`, once the mailbox exists.
- `social`: any handles, for example `{ instagram: '@example' }`.
- `projectFile` and `kitFile`: if the file extensions change, put the new extension first in `acceptedExtensions` and **keep every older one in the list** (`.qmotion`, `.qbrand` and the ones after), so files people saved before the rename still open. The same for a new `format` id: keep the old ones in `acceptedFormats`. Record the outgoing values in `FORMERLY`.

Do not rename these, even though they carry the old working title: the IndexedDB stores `motion-studio-projects`, `-media`, `-meta` and `-fonts` (renaming them loses every project people have on their devices), the package name and the Vite plugin names. `npm run rename:check` lists them as ids.

Then run every check (`npx tsc -b`, `npx eslint .`, `npx vitest run`, `npm run lint:templates`, `npx vite build` and the Playwright suite). The visual suite's reference pictures that show the name (the studio's header, the landing page, the legal pages, the boot screen and any export with the watermark) will differ: look at each difference, then update the pictures with `--update-snapshots`.

## 2. The logo and pictures

The pictures do not spell the name out, but they are its first letter, the interim "S" (D-198):

- `brand/stovida-mark.svg`, `brand/stovida-icon.svg` and `brand/stovida-logo.svg` (the source drawings) and `public/favicon.svg` (the browser icon, a copy of the small mark). All carry the name in their `<title>`.
- The PNGs made from it by `npm run brand`: `public/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`, `favicon-32.png`, `favicon-48.png` and `brand-mark.png` (the top bar's mark).
- The Q, kept unused so the owner can go back: `brand/q-mark.svg`, and `brand/q-source-dark.webp` and `brand/q-source-light.webp`, the owner's original artwork. To go back, copy `brand/q-mark.svg` to `public/favicon.svg` and run `npm run brand -- brand/q-mark.svg`.

If the mark changes, redraw the drawings (or add new ones and list them in `PICTURES` in `scripts/brand-scan.ts`), copy the small mark to `public/favicon.svg`, set the `<title>`s and run `npm run brand -- <small mark> <app icon>`.

## 3. Legal

- `src/legal/company.ts`: the trading name follows `src/brand.ts`. Fill in the real legal entities, addresses, legal contact email and privacy officer as they become known, and move `lastUpdated` to the day the pages change.
- Read each legal page (`/privacy`, `/terms`, `/cookies`, `/refunds`, `/accessibility`) once on the preview after the rename.
- If the legal entity's name changes too, the terms and privacy policy must say so; tell existing users (a notice on the landing page is enough while there are no accounts).

## 4. Hosting and domain (Cloudflare)

- **Cloudflare Pages** (project `qmotionstudio`): add the new .com as a custom domain, and `www` if wanted. Keep `qmotionstudio.pages.dev` working for at least a few months and redirect it to the new address once the new one is proven (a Bulk Redirect or a Page Rule, not a code change).
- **Cloudflare Access applications**: the preview protection (`qms-previews`, `*.qmotionstudio.pages.dev`) and the staging test version (`qms-staging…`) are matched by host name. Add the new host names to each application, or create matching ones, before pointing anything at them.
- **Turnstile**: add the new host names to the widget's allowed hostnames (both the live and the staging one), or sign-in's bot check fails on the new address.

## 5. Accounts (on `accounts-prep`, once it is merged)

In `wrangler.jsonc`, for production and for `staging`:

- `APP_URL`: the new address, for example `https://example.com`.
- `PASSKEY_RP_ID`: the new domain, for example `example.com`.
- `EMAIL_FROM`: for example `New Name <sign-in@example.com>`.
- The Worker's `name` and the D1 `database_name` can stay as they are; they are never shown. Renaming the database means a new database and a migration of every account.

In `server/` on that branch, the product name is still written in `server/auth.ts` (Better Auth's `appName` and the passkey `rpName`), `server/email/templates.ts` and `server/orders/emails.ts` (`PRODUCT`) and `server/plans/emails.ts`. Point them at `src/brand.ts` when the branch is merged; the guard test will list them.

Outside the code:

- **Google OAuth** (Google Cloud console, the OAuth client): add the new address to the authorised JavaScript origins, and `https://<new domain>/api/auth/callback/google` to the authorised redirect URIs. Change the consent screen's app name, home page, privacy policy and terms links. Keep the old entries until the old address is retired.
- **Resend**: add and verify the new sending domain (its DNS records), then change `EMAIL_FROM`. Keep the old domain verified until no email goes from it.
- Secrets set with `wrangler secret put` do not carry the name and need no change.

## 6. Later

- App store names, when the app is in a store: the listing name, the bundle or package id (which can never change once published, so choose it with the final name) and the store screenshots.
- Social accounts and their handles, then `BRAND.social`.

## What users lose

- **Passkeys.** A passkey belongs to the address it was made on (`PASSKEY_RP_ID`). Passkeys made on the old address do not work on the new one. People sign in another way (Google or an email link) and add a new passkey; say so on the sign-in page for a few weeks.
- **What is stored in the browser.** Projects, photos, fonts and settings live in the browser under the site's address. A person who opens the new address starts with an empty studio; their work is still at the old address. Before redirecting the old address, ask people to save a project file (Menu → Save project file) and open it on the new address, or keep the old address serving the app for a while.
- **The installed app.** An app installed from the old address keeps opening the old address. People install it again from the new one.
- **Test accounts.** Accounts made on the staging test version stay on the test database (`qms-accounts-staging`); they are not moved to production and do not carry over.
- **Saved project and brand kit files** keep working: the new version still opens `.qmotion` and `.qbrand` files.
