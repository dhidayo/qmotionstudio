## D-242 — AI controls in the admin console: switches, credit costs, monthly credits and this month's use

The owner asked for a page in the admin console where the platform admin can switch the AI features on or off, set what each use costs and how many credits each plan gets, and see how many credits were used this month. It is built on 26 December 2026.

**The page.** A new console section, AI (`/admin#ai`, `src/admin/sections/AiSection.tsx`), between Custom plan calculator and Audit log. It works on a computer and a phone. It has three parts:
- *Features.* One switch each for Describe your design, Change it by asking, Write a caption and Subtitles. Beside each, the page says plainly whether it is running. When the server has it off it says "Switched off on the server; ask your developer.", and when the key or the speech service is missing it says that the server is not set up yet.
- *Credits.* What each use costs (design, change, caption, and subtitles per started minute) and the credits each month for Free, Pro and Team (Team is per person, pooled across seats). Each field shows its default and is marked when changed. Bounds: a cost is a whole number from 1 to 100, so nothing becomes free by mistake; a month's credits are a whole number from 0 to 100,000, and 0 gives a plan no AI. The page checks as you type; the server checks again and keeps nothing if any value is wrong. Reset to defaults asks first.
- *Credits used this month.* By plan: how many accounts used AI and how many credits. Counts only, from the `ai_usage` table, by each pool's plan now. A team counts once, as its owner, and a pool whose account has since been deleted shows as "Accounts since deleted". No prompt, answer, name or email is shown or kept.

**The master switch.** The Worker variables stay in charge. A design feature runs only when `AI_DESIGN_ENABLED` is "1", the key is set, and the admin has it on. Subtitles run only when `CAPTIONS_ENABLED` is "1", the speech binding is there, and the admin has them on. The admin can switch a feature off, but never on past the server. The page receives only yes or no for each variable, key and binding, never a value.

**Storage.** One JSON row in the existing `admin_setting` table (key `ai.settings`), beside the calculator's rates, so **no migration is needed**. A row that cannot be read, or holds values outside the bounds, falls back to the defaults for those values, and a missing switch stays on. Settings are kept in memory for a minute in each Worker instance, like the price list (`server/memo.ts`), and forgotten the moment the admin saves. Another Worker instance can show the old values for up to a minute.

**Checks and audit.** `GET /api/admin/ai`, `POST /api/admin/ai` and `POST /api/admin/ai/reset` go through the admin console's usual checks: an admin on the list, a passkey sign-in, the studio's own origin, JSON under 64 KB, a sign-in from the last 10 minutes for a change, and the admin rate limit. Each change is written to the audit log as `ai.settings.changed` or `ai.settings.reset`, with before and after for only the values that changed (for example `cost.design: null → 12`, where null is the default).

**What the studio and the Worker read.** The Worker reads the settings only on `/api/ai/…` paths. `/api/ai/status` now also says which of the three design features are on (`features`), and it reports AI as off when all three are off. A feature that is switched off answers 503 `AI_DISABLED` and takes no credits. The credit costs and allowances in every answer use the admin's numbers. The studio hides each menu entry (Describe your design, Change it by asking) and the Write a caption button on its own switch. A Worker from before this change sends no `features`, which the studio reads as all on.

**Tests.** Server unit tests cover the bounds, reading a stored row, the minute's memory and forgetting it, what runs, and the counts by plan (`server/ai/settings.test.ts`). Admin API tests cover each guard (another site, not JSON, too big, not an admin, no recent sign-in, email code only), validation, the audit entries, the studio seeing a change at once, and reset (`server/adminApi.test.ts`). The AI and subtitles route tests cover the per-feature switch and the admin's numbers. A browser test drives the page against the real Worker (`tests/accounts/admin.spec.ts`).

Choices made for the owner, all easy to change:
- No new migration: the existing `admin_setting` table already holds admin settings as JSON.
- Every feature defaults to on in the admin settings, so nothing changes until the admin switches something off; the server variables still default to off.
- A cost cannot be 0. If the owner wants a free action, the lower bound is one line in `server/ai/settings.ts`.
- This month's use is grouped by each account's plan now, not the plan it had when the credits were used, since only counts are kept.

Considered and not done:
- A new `ai_settings` table: it would hold one row, and `admin_setting` already does this job.
- Letting the admin switch a feature on when the server has it off: the variables are the safety net for cost and privacy wording, and a database row should not be able to pass them.
- Per-person use, or the most active accounts: the privacy policy promises counts only, and the owner asked for totals by plan.
- Spreading a change to every Worker instance at once: the price list already accepts a delay of up to a minute, and the studio reads the status again when it opens.
- Separate on and off switches for the voice-over: it uses no AI service and no credits.
