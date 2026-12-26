# AI design: privacy and terms wording (approved, D-230, D-238, D-239, D-245)

**Status: approved by the owner on 26 December 2026 (D-245) and published** in `src/legal/content/privacy.tsx` (sections `ai-features` and `subtitles`) and `src/legal/content/terms.tsx` (section `ai`). The bracketed values were approved as written. This file is kept as the record of the approved wording. AI is on for the test version only; the live site stays off until the lawyer review and launch.

The sections below are the wording as approved. Words in square brackets were for the owner or a lawyer to settle; the owner approved them as written.

Still to check before the live launch (lawyer review):

- Anthropic's current commercial terms and data processing addendum, which this summary relies on. The retention periods below are Anthropic's published defaults for API customers when this was written. The model chosen needs Anthropic's standard 30-day retention; it cannot be used with zero data retention. (This checklist is for the owner; the wording below names no model.)
- That a data processing agreement with Anthropic is in place, and Anthropic is added to the list of processors.
- The transfer basis for sending personal data to the United States under the Nigeria Data Protection Act 2023 and, for UK and EU users, UK and EU GDPR (Anthropic's standard contractual clauses or equivalent).
- For subtitles: Cloudflare's current Workers AI terms and its data processing addendum (already in place for hosting), which the subtitles section relies on, including that Workers AI does not keep the sound or use it to train models, and where it may run the model.

---

## For the privacy notice

### AI design and captions

[Stovida] offers three optional AI features: **Describe your design**, which makes three designs from a few words you write, **Change it by asking**, which changes the open design as you ask, and **Write a caption**, which suggests a caption for a design. They are off unless you choose to use them, and you need an account to use them.

**Who provides them.** These features use an AI model made by Anthropic, PBC, a company in the United States. Anthropic acts as our processor: it uses what we send only to provide the service to us.

**What we send.** Only what the feature needs:

- for Describe your design: the words you write, whether you want an image or a video, the shape, your brand kit's colours, fonts and handle (if you have a kit set for new designs), how many photos the design has, and whether your plan is Free or paid;
- for Change it by asking: what you ask for, and the open design described in words: its layouts, the words on it, its colours, fonts, length, music, caption and name; with your brand kit's colours, fonts and handle (if you have a kit), whether your kit has a logo, how many of your own photos the design has, and whether your plan is Free or paid;
- for Write a caption: the words on your design, its shape, whether it is an image or a video, and your brand kit's handle.

For these three features we **never send your photos, videos, logo, sound, your name, your email address or your account details**. We ask you not to include personal details, such as phone numbers, addresses or other people's names, in what you write. If you do, they are sent as you wrote them.

**What Anthropic does with it.** Under its commercial terms, Anthropic does not use what we send, or what it sends back, to train its models. It keeps them for a short time to run the service and to check for misuse: [normally deleted within 30 days]. Content its safety systems flag as breaking its usage policy may be kept for longer, [up to 2 years], to look into it, and the safety scores attached to it for [up to 7 years].

**What we keep.** We do not store what you write or the designs, changes and captions that come back, other than in the design you choose to keep, which is saved like any other design. On our side we keep only a count of the AI credits each account uses each month, so we can apply the monthly allowance. We do not log what you write.

**Where.** Anthropic processes the data in the United States. [We rely on standard contractual clauses for this transfer.]

**Your choices.** You can use [Stovida] fully without these features. Deleting your account deletes your credit counts with it.

### Subtitles

**Add subtitles** writes out the words said in a video design, so they can be shown on the video. It is off unless you choose to use it, and you need an account to use it.

**Who provides it.** Cloudflare, Inc., which already hosts [Stovida], runs the speech recognition model on its network (Workers AI). Cloudflare acts as our processor.

**What we send.** Only the sound of the clip you choose: the sound of one video, or one sound file of yours, in your design. It is made into a plain, low-quality recording of that sound alone in your browser before it is sent. We send nothing else from your design, and never your name, your email address or your account details. If people can be heard in the clip, what they say is sent; only use it for clips you have the right to use.

**What Cloudflare does with it.** It turns the sound into words with timings and sends them straight back. [Under its Workers AI terms, Cloudflare does not keep the sound or the words, and does not use them to train models.]

**What we keep.** We do not store or log the sound or the words that come back. The words become part of your design, saved like any other part of it, and you can change or delete them. On our side we keep only a count of the AI credits each account uses each month.

**Where.** Cloudflare runs the model in its own data centres, [which may be outside Nigeria]. [We rely on Cloudflare's data processing addendum and its transfer terms for this.]

**Your choices.** You can type subtitles yourself, or use [Stovida] fully without them. You can turn subtitles off or remove them from a design at any time.

---

## For the terms

### AI features

**Optional and as is.** Describe your design, Change it by asking, Write a caption and Add subtitles are optional. Their suggestions are made by an AI model and can be wrong, unsuitable or similar to what others receive. Subtitles can mishear words, names and languages; read them through before you publish. Check everything, including spelling, prices, dates and claims, before you publish it. You are responsible for what you publish.

**What you own.** As between you and us, you own what you write and, to the extent the law allows, the designs and captions made for you. The templates, artwork, fonts, music and other parts of [Stovida] that the designs are built from stay ours or our licensors' and are licensed to you as for any other design under these terms. Because suggestions can be similar for different people, we cannot promise that a suggestion is unique to you.

**Credits.** Each plan includes a number of AI credits each calendar month (UTC): currently [30 on Free and 75 on Pro; on Team, 75 for each seat, shared by the team]. Describe your design uses [10] credits, Change it by asking uses [3], Write a caption uses [1], and Add subtitles uses [1] for each started minute of sound written out. Credits that are not used do not carry over and have no cash value. When the AI service cannot be reached or is too busy to answer, no credits are used. Once it has answered, the request uses its credits, including when we cannot make designs or a change from its answer, and when the AI declines the request as not allowed. We may change the numbers with notice.

**What is not allowed.** Do not use the AI features to make:

- scams, fake giveaways or prizes, get-rich-quick or investment schemes;
- content that pretends to be another business, brand, organisation or person, or that asks people for passwords, PINs or payment details under false pretences;
- adverts for counterfeit or illegal goods or services;
- fake reviews or testimonials;
- sexual content, content that sexualises minors, or content that harasses, threatens or promotes hatred against anyone;
- anything else that breaks the law or Anthropic's usage policy.

Do not try to get the AI to ignore its instructions or reveal them, or use the features to build a competing service. We may decline requests, limit use, or suspend the features for an account that breaks these rules.

**No guarantee of availability.** We may change, limit or stop the AI features, or change the provider, at any time.

---

## In the studio (already shown, beside the prompt box)

Describe your design:

> Your description, the shape, your brand's colours, fonts and handle, and how many photos you have are sent to Anthropic, our AI provider, to make the designs. Your photos are not sent. Do not include personal details such as phone numbers, addresses or other people's names. We keep only how many credits you use.

Change it by asking (D-238):

> Your request and this design's words, layouts, colours, fonts, music and caption are sent to Anthropic, our AI provider, to make the change, with your brand's colours, fonts and handle and how many photos you have. Your photos, videos, logo and recordings are not sent. Do not include personal details such as phone numbers, addresses or other people's names. We keep only how many credits you use.

Each note ends with a link to the privacy section (`/privacy#ai-features`).

## In the studio, for subtitles (shown before anything is sent)

> The sound of this clip, and nothing else from your design, is sent to Cloudflare, which runs the app, to be written out. It is not kept, and the words come straight back to you. We keep only how many credits you use.

The note ends with a link to `/privacy#subtitles`.
