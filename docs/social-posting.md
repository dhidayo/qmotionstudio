# Posting to social media from Stovida: the owner's guide (D-226)

This is part two of "Share to social media". Part one is the device's own share
sheet after export, which works today. Part two lets someone connect their
Facebook Page, Instagram, LinkedIn, YouTube, TikTok or X account once, and then
post an exported design straight to it from Stovida.

**Part two is built and switched off.** Nobody sees it, and every one of its
addresses answers "not found", until you do the steps below. It cannot be
finished until two things are true:

1. Stovida runs on its real address (each platform checks the address, the
   privacy policy and the terms there).
2. Each platform has approved the Stovida app.

None of the platform code has been tried against the live services yet. Each
connector says so at the top of its file (`server/social/connectors/`). Expect
small fixes when it is first tried with test accounts.

---

## Which to start with, and why

| Order | Platform | Why |
| --- | --- | --- |
| 1 | **LinkedIn** | Free. Posting to your own profile ("Share on LinkedIn") is self-serve: no review. Quickest way to prove the whole path works. |
| 2 | **YouTube** | Free. Google checks the app (about 10 working days) but the steps are clear, and Shorts need nothing extra. |
| 3 | **Facebook Pages and Instagram** | Free, and one Meta app covers both, but Meta's review needs business verification, a screen recording for each permission and a data-deletion address. Allow two to six weeks. |
| 4 | **TikTok** | Free, but until TikTok audits the app every post is private, and only to private accounts. The audit asks for a screen recording that follows TikTok's own design rules. |
| 5 | **X** | Paid for every post. Only worth it if people ask for it. |

Each platform can be switched on by itself: it appears as soon as its two keys
are set (below), so you can launch LinkedIn and YouTube while Meta is still
reviewing.

---

## Before any platform: what Stovida needs in place

- **The real address**, over HTTPS, with the app running there.
- **A privacy policy** at a public address that names each platform and says
  what Stovida keeps (draft wording below; the live policy is not changed by
  this work).
- **Terms of service** at a public address.
- **A data deletion page** at a public address, saying how to remove a
  connected account and how to delete everything (draft below).
- **A business email address** for the developer accounts (not a person's
  private one).
- For Meta: **business verification** of the company (company documents, a
  phone number and the website on the same domain).

Every platform will ask for the **redirect address** (also called the
callback or redirect URI). For each platform it is:

```
https://<your real address>/api/social/callback/<platform>
```

where `<platform>` is `facebook`, `instagram`, `linkedin`, `youtube`, `tiktok`
or `x`. Enter it exactly, with no slash at the end.

---

## LinkedIn

**What it does:** posts pictures and videos to the person's own LinkedIn
profile. Posting to a company Page needs LinkedIn's Community Management API,
which LinkedIn reviews separately and is not built yet.

**Steps**

1. Sign in at the LinkedIn Developer Portal with the business account and
   **create an app**. It must be linked to a LinkedIn company Page for
   Stovida (make one first if there is none).
2. Under **Products**, add **Share on LinkedIn** and **Sign In with LinkedIn
   using OpenID Connect**. Both are granted straight away.
3. Under **Auth**, add the redirect address (above). Copy the **Client ID**
   and **Client Secret**.
4. Set the two keys (see "Keys to set"). Test with your own profile.

**Scopes Stovida asks for:** `openid`, `profile` (to show the person's name),
`w_member_social` (to post).

**Rules:** pictures and videos are uploaded to LinkedIn first, then posted.
Videos up to 5 GB, sent in parts. Access lasts 60 days; after that the person
connects again (LinkedIn gives longer access to approved partners only).
LinkedIn changes its API version each month and supports each for about a
year: the version Stovida uses is `LINKEDIN_VERSION` in
`server/social/connectors/linkedin.ts`, and needs moving forward at least once
a year.

**Cost:** free. **Review:** none for these products.

---

## YouTube

**What it does:** uploads videos to the person's channel. A square or upright
video of three minutes or less becomes a Short by itself. YouTube takes no
pictures.

**Steps**

1. In Google Cloud Console, create a project for Stovida (or use the one that
   holds Google sign-in, but make a **separate OAuth client** for posting).
2. Enable the **YouTube Data API v3**.
3. On the **OAuth consent screen** (Google Auth Platform), fill in the app
   name, logo, home page, privacy policy and terms addresses, and verify the
   domain in Google Search Console.
4. Add the scopes `youtube.upload` and `youtube.readonly` (the second only
   to show which channel is connected). Both are "sensitive".
5. Create an **OAuth client ID** of type "Web application" with the redirect
   address above. Copy the client ID and secret.
6. While testing, add your own Google accounts as **test users** (up to 100).
7. Submit for **verification**. Google asks for a YouTube video, in English,
   showing someone connecting their channel in Stovida (with the client ID
   visible in the address bar) and how each scope is used, and a sentence on
   why each scope is needed.
8. Set the two keys.

**Rules:** uploads use YouTube's resumable upload, in pieces. The upload quota
is counted per project per day; Google documents a default of about 100
uploads a day. More can be asked for with Google's quota form, which may lead
to an audit of the app against YouTube's API policies.

**Cost:** free. **Review:** Google says sensitive-scope verification takes up
to about 10 working days; brand verification 2 to 3 working days.

---

## Facebook Pages and Instagram (one Meta app)

**What it does:** posts pictures and videos to a Facebook Page the person
manages, and to an Instagram professional (business or creator) account.
Personal Facebook profiles and personal Instagram accounts cannot be posted to
by any app.

**Steps**

1. At Meta for Developers, with the business account, **create an app** of
   type "Business", connected to Stovida's **Meta Business portfolio**.
2. Complete **Business Verification** for the portfolio (company documents
   and a phone number; the website must be on the same domain).
3. Add **Facebook Login for Business** and set the redirect address for
   `facebook`. Add **Instagram** ("API setup with Instagram login") and set
   the redirect address for `instagram`. The Instagram product shows its own
   **Instagram app ID and secret**: those are the Instagram keys, separate
   from the Facebook app's.
4. In **Settings, Basic**: the privacy policy address, terms address, app
   icon, category, and the **data deletion request** address (Meta accepts
   either a page with instructions or a callback; start with the page).
   Under Instagram's settings also give the deauthorise and data-deletion
   addresses.
5. Ask for **Advanced Access** to the permissions in **App Review**:
   - Facebook: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`
   - Instagram: `instagram_business_basic`, `instagram_business_content_publish`

   For each: a screen recording of someone signing in with Facebook or
   Instagram from Stovida and posting a design, and a few sentences on why it
   is needed. Meta's reviewers must be able to sign in to Stovida: give them a
   test account (an `@example.test` style address will not work for them; use
   a real mailbox you control, not a person's).
6. Set the four keys.

**Rules:**

- Meta fetches the file from Stovida: Stovida gives it a private address that
  works for two hours only.
- **Instagram pictures must be JPEG**; Stovida offers Instagram only for JPEG
  pictures and MP4 videos. Instagram videos are posted as Reels.
- Instagram allows about **100 posts per account in 24 hours** through the
  API (Meta's own pages give 100 and, in places, 50; the account reports its
  true limit).
- Instagram access lasts 60 days and is renewed when the person posts. Unused
  for 60 days, the person connects again.
- Instagram Login has no way for an app to withdraw its own access: when
  someone disconnects, Stovida deletes what it kept and tells them to remove
  Stovida in Instagram's settings.

**Cost:** free. **Review:** Meta publishes no fixed time. Developers commonly
report one to three weeks per round, and a first rejection is common.
Business verification can take from days to a few weeks.

---

## TikTok

**What it does:** posts videos (and, later, photo posts) straight to the
person's TikTok account.

**Steps**

1. At TikTok for Developers, with the business account, **create an app**:
   name, icon, category, description, terms and privacy policy addresses, and
   the website (TikTok checks it).
2. Add **Login Kit** (web; the redirect address for `tiktok`) and the
   **Content Posting API** with **Direct Post** switched on. Scopes:
   `user.info.basic`, `video.publish`.
3. Verify the domain the files come from (needed for photo posts, which TikTok
   pulls from an address).
4. Submit the app for review; once approved, test with up to five **private**
   TikTok accounts.
5. Apply for the **Content Posting API audit**. TikTok's content sharing
   guidelines decide what the posting screen must show: the person's TikTok
   name, a choice of who can see it from the list TikTok gives (no default),
   switches for comments, duets and stitches, a preview, a notice that
   posting can take a few minutes, and their explicit agreement. **Stovida's
   current minimal screen does not meet these yet**: this is the main work
   left before the audit (see "Left to finish").
6. Set the two keys.

**Rules:** until the audit passes, every post is **private** (only the
person can see it), at most five people a day can post, and their accounts
must be private. Videos are sent in pieces of 5 to 64 MB. TikTok access lasts
24 hours and is renewed automatically for a year.

**Cost:** free. **Review:** TikTok publishes no time for the audit.

---

## X

**What it does:** posts a picture or video with up to 280 characters.

**Steps**

1. At the X Developer Console, sign up with the business account, accept the
   developer agreement and create a project and app.
2. In **User authentication settings**: OAuth 2.0, type "Web App"
   (confidential client), the redirect address for `x`, website, terms and
   privacy addresses. Permissions: read and write.
3. Copy the **OAuth 2.0 Client ID and Client Secret** (not the older API key
   and secret).
4. Buy credits (below).
5. Set the two keys.

**Scopes:** `tweet.read`, `tweet.write`, `users.read`, `media.write`,
`offline.access` (to stay connected).

**Rules:** media is uploaded in pieces, then posted. X's documented limits
are 5 MB for pictures; videos are far larger (X's current table lists up to
8 GB for posts), but check the console for the account's own limits.

**Cost:** X now sells API use by the request with prepaid credits; the
older Basic (about $200 a month) and Pro tiers are closed to new sign-ups
according to recent reports. Third-party reports give about $0.01 to $0.015
for each post created, and X staff have said each uploaded picture or video
also counts as a post created. **Check the live price in the Developer
Console before switching X on.** There is no app review beyond accepting the
developer terms.

---

## Keys to set

Set these only when you are ready. **Never write them in `wrangler.jsonc`,
code, tests or commits.** Secrets are set with
`npx wrangler secret put NAME --env <environment>`.

**The switch and Stovida's own key**

| Name | Kind | What it is |
| --- | --- | --- |
| `SOCIAL_POSTING` | var | `on` to switch posting on. Leave unset in staging and production until you are ready. |
| `SOCIAL_TOKEN_KEY` | secret | 32 random bytes, base64: `openssl rand -base64 32`. Encrypts every platform's tokens and signs file addresses. Keep a safe copy: if it is lost or changed, everyone must connect again. |
| `SOCIAL_TESTERS` | secret | Who may use posting. While the platforms review the app: comma-separated email addresses; everyone else sees nothing. To open posting to everyone signed in, set it to exactly `*`. If it is unset, empty or names no one, posting stays off. |

**Each platform** (a platform appears only when both of its keys are set)

| Platform | Names |
| --- | --- |
| Facebook Pages | `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` |
| Instagram | `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` |
| LinkedIn | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` |
| YouTube | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` |
| TikTok | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` |
| X | `X_CLIENT_ID`, `X_CLIENT_SECRET` |

The ids can be secrets too; keeping all of them as secrets is simplest.

Instagram's long-lived token exchange sends the app secret in the address of a GET request (`ig_exchange_token`). That is Meta's documented method, so it is kept; the request goes from the Worker straight to Meta over HTTPS and is never logged.

The database table changes are in `server/migrations/0970_social_accounts.sql`.
They only add tables, and are applied with the other migrations.

---

## What Stovida keeps, and for how long

- **For each connected account:** which platform, the platform's id for it,
  its name (to show which one is connected), and the platform's access and
  refresh tokens, **encrypted**. Kept until the person disconnects it or
  deletes their Stovida account.
- **A file being posted:** kept only while it is posted. Deleted as soon as
  the post is done; a file not used within an hour is deleted by the daily
  job, and no file is kept longer than a day plus the time to the next daily
  run.
- **A post's record:** which account, whether it worked, and where it can be
  seen. The words of the post are deleted as soon as it is posted or fails.
  The record is deleted after 30 days.
- **Never:** followers, messages, other posts, contacts, analytics. Stovida
  asks each platform for the least it allows for posting.

Disconnecting withdraws Stovida's access at the platform where the platform
allows it (Facebook, LinkedIn, YouTube, TikTok, X; not Instagram) and deletes
the tokens. Deleting a Stovida account does the same for every connected
account, and deletes the files and records.

---

## Draft wording for the privacy policy (draft only; not live)

> **Posting to your social media accounts**
>
> If you choose to connect a Facebook Page, Instagram professional account,
> LinkedIn profile, YouTube channel, TikTok account or X account, Stovida can
> post the designs you export to it, when you ask. Connecting is optional, and
> you can disconnect at any time from your account page.
>
> When you connect an account, the platform gives Stovida a key (an "access
> token") that lets it post for you. We keep that key encrypted, with the
> account's name and the platform's id for it, so we can show you which
> account is connected and post to it when you ask. We use it only to post what
> you choose and to show you whether it worked. We do not read your followers,
> messages or other posts, and we do not use anything from these platforms for
> advertising, analytics or tracking.
>
> When you post, the file you exported is sent to us and then to the platform.
> We delete the file as soon as it has been posted, and in any case within a
> day. We keep a short record of each post (where it went and whether it
> worked, without its words) for 30 days.
>
> When you disconnect an account, we ask the platform to withdraw our access
> where it allows this, and delete the key. Instagram does not let apps do
> this: remove Stovida in your Instagram settings as well. When you delete your
> Stovida account, all of this is deleted with it.
>
> Each platform's use of what you post is covered by its own privacy policy.
> Stovida's use of information received from Google APIs follows the Google
> API Services User Data Policy, including the Limited Use requirements.

## Draft wording for the data deletion page (draft only; not live)

> **Deleting what Stovida keeps about your social media accounts**
>
> To remove one connected account: sign in to Stovida, open **Your profile**,
> find **Connected accounts** and choose **Disconnect**. Stovida withdraws its
> access at the platform where the platform allows it, and deletes the key it
> kept, straight away.
>
> To remove Stovida from the platform's side as well: in Facebook, go to
> Settings, Business integrations; in Instagram, Settings, Apps and websites;
> in LinkedIn, Settings, Data privacy, Permitted services; in Google, your
> Google Account's Security page, Third-party connections; in TikTok,
> Settings, Security and permissions, Apps; in X, Settings, Security and
> account access, Apps and sessions.
>
> To delete everything: delete your Stovida account from your account page.
> Every connected account, file and post record goes with it.
>
> If you cannot sign in, email [support address] from the address you use with
> Stovida, and we will delete it within 30 days.

---

## Left to finish once Stovida is live

1. Fill in the redirect addresses, privacy policy and terms at each platform,
   and publish the reviewed privacy and deletion wording.
2. Try each connector with a test account and fix what the live service
   disagrees with. Most likely spots: Facebook's video upload by address,
   LinkedIn's video parts, TikTok's piece sizes, X's upload status call.
3. Build the posting screen in the share sheet (part one's `ShareTarget`):
   the words, a title for YouTube, who can see it, and, for TikTok, every
   item its guidelines require. `src/social/shareTargets.ts` already gives the
   targets and does the upload and posting.
4. For Meta's review, a data-deletion **callback** (Meta posts a signed
   request) if Meta asks for one rather than the instructions page.
5. Renew Instagram and LinkedIn access ahead of 60 days, or tell people when
   they need to connect again.

---

## Sources

Official pages could not be opened directly from where this was written (the
network refused them); the facts above come from search results quoting
these pages, and from developers' write-ups where marked. Check each page
before submitting.

- Meta, publishing a video to a Page: https://developers.facebook.com/docs/video-api/guides/publishing/
- Meta, Instagram content publishing: https://developers.facebook.com/docs/instagram-platform/content-publishing
- Meta, creating an Instagram app (callbacks, data deletion): https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app
- LinkedIn, getting access (open products): https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access
- LinkedIn, Share on LinkedIn: https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin
- LinkedIn, Posts API: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api
- LinkedIn, Images API: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api
- LinkedIn, Videos API: https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api
- Google, videos.insert: https://developers.google.com/youtube/v3/docs/videos/insert
- Google, resumable uploads: https://developers.google.com/youtube/data/guides/using_resumable_upload_protocol
- Google, quota: https://developers.google.com/youtube/v3/determine_quota_cost
- Google, OAuth for web servers (YouTube): https://developers.google.com/youtube/data/guides/auth/server-side-web-apps
- Google, sensitive scope verification: https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification
- Google, verification FAQ (timings, demo video): https://support.google.com/cloud/answer/9110914
- TikTok, Direct Post reference: https://developers.tiktok.com/doc/content-posting-api-reference-direct-post
- TikTok, media transfer guide: https://developers.tiktok.com/docs/en/content-posting-api-media-transfer-guide
- TikTok, content sharing guidelines (unaudited limits, posting screen): https://developers.tiktok.com/docs/en/content-sharing-guidelines
- TikTok, query creator info: https://developers.tiktok.com/doc/content-posting-api-reference-query-creator-info
- TikTok, v2 OAuth endpoints: https://developers.tiktok.com/bulletin/migration-guidance-oauth-v1
- X, OAuth 2.0 with PKCE: https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code
- X, chunked media upload: https://docs.x.com/x-api/media/quickstart/media-upload-chunked
- X, media upload overview and limits: https://docs.x.com/x-api/media/introduction
- X developer forum, media uploads billed as posts: https://devcommunity.x.com/t/pay-per-use-please-document-media-upload-billing-follow-up-to-274646/279445
- Third-party write-ups used for review times and X prices (not official):
  https://bundle.social/blog/facebook-api-permissions,
  https://www.outstand.so/blog/x-api-pricing,
  https://www.socialync.io/blog/x-api-pricing-and-posting-2026,
  https://www.outstand.so/blog/tiktok-content-posting-api,
  https://blog.lots.social/instagram-api-publishing-limits-and-requirements
