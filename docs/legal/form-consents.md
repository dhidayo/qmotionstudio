# Consent wording and behaviour on forms (D-194)

This file says exactly what each form that collects anything from a person must say, and how its checkboxes behave. Part 1 is the live site, done in D-194. Part 2 is the accounts and plans branches (D-187, D-188, D-190), which get the same treatment when they are merged; nothing there was changed in D-194.

## Rules for every form

1. **Nothing is ticked in advance.** Every checkbox starts empty. A person ticks it themselves.
2. **Agreeing to the terms is separate from marketing.** They are never the same box, and agreeing to the terms never signs anyone up for marketing.
3. **No marketing by default.** A marketing box is optional, unticked, and only shown once we actually send marketing. Today we send none, so no form shows one.
4. **Links open the real pages**: `/terms`, `/privacy` and, for orders, `/refunds`. Inside the studio they open in a new tab, so the work in progress is not lost, and say "(opens in a new tab)" to screen readers.
5. **The notice sits next to the button it applies to**, before the person presses it, in text with at least 4.5:1 contrast.
6. **Errors are tied to their fields**: a required box left empty shows a message linked to it with `aria-describedby`, focus moves to the first problem, and the message is announced.
7. **Codes can be pasted** (WCAG 3.3.8): a one-time code field accepts paste and the browser's autofill (`autocomplete="one-time-code"`, `inputmode="numeric"`), with no per-digit boxes that block pasting.

## Part 1: the live site (done)

The live site has no email field, no name field, no feedback form and no payment. Photos, videos, fonts and logos that people add stay on their device. These are the places where a person gives or stores anything:

| Place | What it stores | Where | Notice shown |
|---|---|---|---|
| Sign in, in the account menu (`src/ui/shell/AccountMenu.tsx`) | A note that this browser signed in, with the time. No name or email | This device only (`ms.session`) | "By continuing you agree to the Terms and confirm you have read the Privacy policy." under the Sign in button |
| Sign in to export (`src/ui/export/SignInToExport.tsx`) | The same note | This device only | The same notice, under the explanation and above the buttons |
| Sign in, landing page header (`src/landing/Landing.tsx`) | The same note | This device only | None on the button itself: it stores no personal data and leads straight into the studio. The footer of the same page links the Terms and Privacy policy. The accounts branch replaces this button with the sign-in sheet in Part 2, which carries the notice |
| Add photos (`src/ui/media/PhotoPickerDialog.tsx`) | The photos | This device only | "It stays on this device. Nothing is uploaded to a server." with a link to the Privacy policy |
| Project name, brand kit, uploaded fonts, logos | What the person types or adds | This device only | Covered by the studio's notice ("Your photos stay on your device") and the Privacy policy |

The notice is one component, `SignInNotice` in `src/ui/shell/LegalLinks.tsx`, so every sign-in says the same words.

## Part 2: the accounts branch (to apply when merged)

Applied when the live branch was merged into the accounts branch (DECISIONS.md D-194, last paragraph): the sign-in sheet (`src/account/SignInSheet.tsx`), the trial button (`src/landing/pricing/PricingPage.tsx`) and the account deletion warning (`src/ui/shell/AccountMenu.tsx`). On that branch the on-device sign-in of Part 1, and its `ms.session` note, no longer exist.

### Email sign-in, Google and passkeys (the sign-in sheet, `src/account/`)

- **Wording**, under the sheet's buttons and above any code field: "By continuing you agree to the Terms and confirm you have read the Privacy policy."
- "Terms" links to `/terms` and "Privacy policy" to `/privacy`, each in a new tab.
- **No checkbox.** Continuing is the agreement. The notice is shown before the person presses Continue with Google, Email me a code or Use a passkey.
- Reuse `SignInNotice` from `src/ui/shell/LegalLinks.tsx`.
- The code field accepts paste, as in rule 7. Do not split it into six boxes.
- No marketing box on sign-in.

### Trial start (Start 7-day free trial)

- **Wording**: the same as sign-in, "By continuing you agree to the Terms and confirm you have read the Privacy policy.", next to the Start trial button.
- If the person is not signed in, the sign-in sheet shows it first; the trial button shows it again only if the person is already signed in.
- No checkbox and no card.

### Manual order form (`/order`, D-190)

Three checkboxes, in this order, each its own `<input type="checkbox">` with its own `<label>`:

1. **Required, unticked:** "I accept the Terms and the Refund and cancellation policy." ("Terms" links to `/terms`, "Refund and cancellation policy" to `/refunds`.)
2. **Required, unticked:** "I ask you to start my plan straight away and I understand that if I cancel within 14 days I will pay only for the time used."
3. **Optional, unticked, and only shown once marketing exists:** "Send me occasional emails about new designs and features. I can unsubscribe at any time."

Behaviour:

- The Place order button can be pressed at any time. If box 1 or 2 is empty, the order is not sent, each empty required box shows its own error ("Please accept the Terms and Refund policy to order." / "Please confirm you want your plan to start now."), linked with `aria-describedby`, and focus moves to the first one. Do not disable the button instead: a disabled button does not say what is missing.
- Box 3 never blocks the order, and leaving it empty means no marketing.
- Above the button, one line: "Your order is confirmed by hand. Read our Privacy policy to see what we keep."
- Store with the order: which boxes were ticked, the time, and the version date of the Terms and Refund policy (the `lastUpdated` value in `src/legal/company.ts`). This is the record that the person agreed and asked for the plan to start at once.
- The confirmation email repeats the 14-day right to cancel and the "start straight away" choice, because UK law asks for confirmation on a durable medium.

### Account deletion

- The existing warning stays. Add: "We delete your account details within 30 days. Order records are kept for 6 years because tax law requires it." This matches the privacy policy's retention table.
