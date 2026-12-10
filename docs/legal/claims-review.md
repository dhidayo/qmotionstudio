# Claims review (D-194)

Every piece of marketing and help text a visitor sees was read on 9 December 2026: the landing page (header, hero, how it works, showcase, Image and Video, what is in the studio, how it works today, pricing, last call, footer), Start here and the purpose captions, the help and shortcuts window, the account menu, the export window's sign-in question, the photo picker, the studio's empty states and notices, the page's meta description and the app manifest.

We looked for claims we cannot prove: "best", "fastest", "#1", "professional quality", privacy promises the code does not keep, "free forever", comparisons with named competitors, user counts, testimonials, and "no watermark" where a watermark exists. A search of the text found no "best", "fastest", "#1", "professional", "free forever", "unlimited", competitor names, user counts or testimonials.

The privacy statements that remain ("Nothing is uploaded", "Your photos stay on your device", "Everything happens in your browser") were checked against the code: the security policy's `connect-src 'self'` stops the page sending anything to another site, there is no upload code, and projects and media live in IndexedDB (`src/persist/db.ts`). They are true today and were kept.

"A small mark on what you export" (Free) and "No mark on what you export" (Pro) match the watermark in `src/core/render/postFx.ts`, which is drawn only for the Free plan. Kept.

## Changes

| Where | Before | After | Reason |
|---|---|---|---|
| Landing, hero | "No editing skills needed." | "You do not need to have edited before." | A promise about every person's skill that we cannot prove; the new line says only who it is for |
| Landing, Image and Video | "Export an MP4 up to 1080p for any feed." | "Export an MP4 up to 1080p for your social feeds." | Not every feed accepts every MP4 (size, length and codec limits differ) |
| Landing, What is in the studio | "Made for everyone" | "Built with access in mind", with a link to the accessibility statement | "Everyone" claims full accessibility; the statement lists what does not work yet |
| Landing, How it works today | "Accounts are on the way, with storage to keep designs online and work on them with others. When they arrive, you will choose what goes online." | "We are working on accounts, which may add online storage and sharing. If they do, you will choose what goes online, and our privacy policy will say what is kept." | Promised features and a date-free commitment that may change; now said as plans, with the privacy policy as the record |
| Account menu | "Accounts are coming: sign in anywhere, keep your designs online and work on them with others. Today your projects are kept in this browser." | "We are working on accounts, with online storage and sharing planned. Today your projects are kept in this browser." | Same reason: planned, not promised |
| Export, Sign in to export | "Signing in keeps your exports and, soon, your designs with your account. For now it is on this device, and your design stays just as it is." | "For now, signing in is on this device only: it stores no name or email, and your design stays just as it is." followed by the sign-in notice | Signing in does not keep any exports today; the old line said it did |
| Studio notice, computer | "Q Motion Studio is in development. Features may change and work may be lost — use at your own risk, and export anything you want to keep. Your photos stay on your device; nothing is uploaded." | "In development: features may change and work can be lost, so export what you want to keep. Use it at your own risk, as our Terms explain. Your photos stay on your device." with links to the Terms, Privacy, Cookies and Accessibility | Keeps the warning, links it to the terms that explain what "own risk" means under consumer law, and lifts it to 4.5:1 contrast |
| Studio notice, phone | "In development — use at your own risk. Nothing is uploaded." | "In development: use at your own risk. Terms" (a link) | As above; the phone's line has room for one link |
| Landing footer | "Q Motion Studio is in development. Features may change, so export anything you want to keep." | "Q Motion Studio is in development. Features may change and work can be lost, so export anything you want to keep. You use it at your own risk, within the limits our Terms set out." | The owner asked to keep "use at your own risk" and link it to the terms |
| Photo picker | "It stays on this device — nothing is uploaded to a server." | "It stays on this device. Nothing is uploaded to a server." with a link to the privacy policy | Same claim, now linked to the policy that explains it |
| Design names (7) | "YouTube Bold", "Polaroid Pass", "Polaroid Drop", "Coverflow Glide", "Coverflow Snap", "Soft Coverflow", "Ken Burns Relay" | "Bold Thumbnail", "Instant Print Pass", "Instant Print Drop", "Cover Glide", "Cover Snap", "Soft Cover Row", "Slow Pan Relay" | Other companies' trademarks, or a person's name, used as product names. See the risk register |
| Design descriptions (3) | "The classic coverflow…", "Coverflow that holds…", "A gentler coverflow…" | "A row of photos…", "A turning row that holds…", "A gentler turning row…" | As above |

## Checked and kept

| Text | Why it stays |
|---|---|
| "Your photos, moving in minutes." | Opening a design with sample photos and exporting takes minutes; it promises nothing measurable beyond that |
| "Works offline … Install it like an app." | True once the site has loaded once (service worker, D-112, D-171) |
| "It opens in your browser. Nothing to install." | True |
| "Free while Q Motion Studio is in its test release. Pro is coming." | True, and says it will change |
| Meta description: "Turn your photos into posts and videos that move. Pick a design, add your photos, export." | Describes the product |
| Manifest: "Turn your photos into posts and videos that move." | As above |
| Platform names ("Reels, TikTok and Stories", "Instagram feed", "YouTube thumbnail") | Descriptive use, to say what a size is for; the terms say we are not connected with those companies |
