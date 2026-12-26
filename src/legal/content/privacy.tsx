import type { Company } from '../company';
import type { LegalDoc } from '../LegalLayout';
import { LEGAL_PAGES } from '../pages';
import { ContactLine, Entities, PrivacyOfficer, Table } from '../parts';
import { BRAND } from '@/brand';

/**
 * The privacy policy (D-194). It says what the site collects without an
 * account, which is almost nothing, and what an account holds (D-187 to
 * D-190), with the reasons, the time each is kept, who helps us, and how
 * people use their rights in each country we serve. The cookies and storage
 * it describes are those listed in content/cookies.tsx.
 */
export function privacyDoc(company: Company): LegalDoc {
  const info = LEGAL_PAGES.find((page) => page.id === 'privacy');
  if (!info) throw new Error('The privacy page is missing from LEGAL_PAGES.');
  return {
    info,
    summary: [
      'Signed out, your photos, videos and designs stay on your device. We do not upload them, and we cannot see them.',
      'Signed in, your projects and the photos, videos and sounds in them are also saved to your account, so they open on your other devices. They are kept until you delete them, and deleting your account deletes them.',
      'We do not use analytics, advertising or tracking. Our host sees the basic details every website sees, such as your IP address.',
      'If you make an account, we keep your email address, your name if you give it, your sign-in records, your plan and any orders. We explain why and for how long below.',
      'You have rights over your data in the UK, the EU, Canada and Nigeria. You can ask to see it, correct it or delete it.',
    ],
    sections: [
      {
        id: 'who',
        title: 'Who we are',
        body: (
          <>
            <p>
              {BRAND.name} is a tool for turning photos into posts and videos. In this policy, &ldquo;we&rdquo; and
              &ldquo;us&rdquo; means the company that runs it in your country. We are the &ldquo;controller&rdquo;: the
              one who decides how your personal data is used.
            </p>
            <Entities company={company} />
            <p>
              In Quebec, the person in charge of protecting personal information is: <PrivacyOfficer company={company} />
            </p>
            <ContactLine company={company} subject="Privacy" lead="For anything about privacy, email us at" />
          </>
        ),
      },
      {
        id: 'today',
        title: 'What we collect without an account',
        body: (
          <>
            <p>
              The studio works inside your web browser. Your photos, videos, sounds, fonts, logos and designs are kept in
              your browser&apos;s own storage on your device. Making a design and exporting it both happen on your
              device. Without an account, nothing you add is sent to us, and we have no copy of it.
            </p>
            <p>
              This also means we cannot recover your work if your browser&apos;s storage is cleared, unless you are
              signed in and it has been saved to your account. Please export anything you want to keep.
            </p>
            <p>
              You do not need an account to use the studio. If you sign in, we keep the details listed in the next
              section, and your browser keeps a sign-in cookie so you stay signed in. When you ask for a sign-in code,
              a security check from Cloudflare (called Turnstile) runs to stop automated abuse. Our{' '}
              <a href="/cookies">cookie and storage policy</a> describes both.
            </p>
            <p>
              Like every website, our hosting provider receives the technical details your browser sends when it asks
              for a page: your IP address (a number that identifies your connection), your browser type, the page you
              asked for and the time. It uses them to deliver the page and to protect the site from attacks. We do not
              use them to build a profile of you.
            </p>
            <p>
              We do not use analytics, advertising, social media plugins or any other tracking. The site loads no fonts,
              scripts or images from other companies, apart from Cloudflare&apos;s security check while you sign in, and
              its security settings stop the page from contacting any other website. If you choose to sign in with
              Google, your browser visits Google&apos;s own page and comes back. Our{' '}
              <a href="/cookies">cookie and storage policy</a> lists everything the site keeps in your browser.
            </p>
          </>
        ),
      },
      {
        id: 'accounts',
        title: 'What we collect when you have an account',
        body: (
          <>
            <p>
              An account is optional. The studio works without one, and your projects are kept on your device whether
              or not you sign in. When you are signed in, they are also saved to your account. An account holds the
              following.
            </p>
            <ul>
              <li><strong>Your email address</strong>, to sign you in with a one-time code and to send messages about your account.</li>
              <li>
                <strong>Your name and picture</strong>, if you give them or if you sign in with Google. When you sign in
                with Google and have no picture, we copy your Google profile picture to our servers once to use as your
                picture; you can change or remove it on your profile page.
              </li>
              <li><strong>Passkeys</strong>: a passkey lets you sign in with your fingerprint, face or device PIN. We keep only a public key, never your fingerprint or face.</li>
              <li><strong>Sign-in records</strong>: when you signed in, from which IP address and which browser, so we can keep your account safe.</li>
              <li><strong>Plan and trial details</strong>: your plan, when it ends, and whether you have used your free trial.</li>
              <li><strong>Orders</strong>: what you ordered, the price, the currency, how you paid and your billing details.</li>
              <li>
                <strong>Your projects and their media</strong>: while you are signed in, each project you work on is saved
                to your account as you edit, with the photos, videos and sounds it uses, so it opens on your other
                devices. We keep the latest versions of each project (5 on Free, 30 on Pro and Team) so you can go back
                to an earlier one. Each file is stored once, however many projects use it. Each design’s small picture
                is stored with your account too, so your list of designs shows it on every device; it is shown only to
                you and, while a design is shared, to your team, and it is deleted with the design. Fonts you upload stay
                on your device. We do not look at your projects or files, except where the law requires it or you ask us to help
                with a problem.
              </li>
              <li>
                <strong>Team messages</strong>: on the Team plan, what you write in your team chat, in groups and in
                direct messages to people on your team, who wrote it and when, who you mentioned, and how far you have
                read each conversation. Only the people in a conversation can read it: everyone on the team for the team
                chat, the group’s people for a group, and only the two of you for a direct message. Team owners and admins
                cannot read direct messages, and can read a group only if they add themselves to it, which the group’s
                people are shown. Neither do we, except where the law requires it. We email you about unread messages unless you turn
                that off in your Inbox. Pictures, videos and sound files you attach to a message are kept with it, and only the people
                who can read the message can open them.
              </li>
              <li>
                <strong>Comments on team designs</strong>: on the Team plan, comments and replies you write on a design shared with your
                team, with any files you attach, who wrote them and when, and who you mentioned. Only people on the design’s team can
                read them. Notes marked Only me stay on your device and are never sent to us.
              </li>
              <li><strong>Messages you send us</strong>, such as a refund request or a report of an accessibility barrier.</li>
            </ul>
          </>
        ),
      },
      {
        id: 'ai-features',
        title: 'AI design and captions',
        body: (
          <>
            <p>
              {BRAND.name} offers three optional AI features: <strong>Describe your design</strong>, which makes three
              designs from a few words you write, <strong>Change it by asking</strong>, which changes the open design as
              you ask, and <strong>Write a caption</strong>, which suggests a caption for a design. They are off unless
              you choose to use them, and you need an account to use them.
            </p>
            <p>
              <strong>Who provides them.</strong> These features use an AI model made by Anthropic, PBC, a company in
              the United States. Anthropic acts as our processor: it uses what we send only to provide the service to us.
            </p>
            <p><strong>What we send.</strong> Only what the feature needs:</p>
            <ul>
              <li>
                for Describe your design: the words you write, whether you want an image or a video, the shape, your
                brand kit&apos;s colours, fonts and handle (if you have a kit set for new designs), how many photos the
                design has, and whether your plan is Free or paid;
              </li>
              <li>
                for Change it by asking: what you ask for, and the open design described in words: its layouts, the
                words on it, its colours, fonts, length, music, caption and name; with your brand kit&apos;s colours,
                fonts and handle (if you have a kit), whether your kit has a logo, how many of your own photos the design
                has, and whether your plan is Free or paid;
              </li>
              <li>
                for Write a caption: the words on your design, its shape, whether it is an image or a video, and your
                brand kit&apos;s handle.
              </li>
            </ul>
            <p>
              For these three features we <strong>never send your photos, videos, logo, sound, your name, your email
              address or your account details</strong>. We ask you not to include personal details, such as phone
              numbers, addresses or other people&apos;s names, in what you write. If you do, they are sent as you wrote
              them.
            </p>
            <p>
              <strong>What Anthropic does with it.</strong> Under its commercial terms, Anthropic does not use what we
              send, or what it sends back, to train its models. It keeps them for a short time to run the service and to
              check for misuse: normally deleted within 30 days. Content its safety systems flag as breaking its usage
              policy may be kept for longer, up to 2 years, to look into it, and the safety scores attached to it for up
              to 7 years.
            </p>
            <p>
              <strong>What we keep.</strong> We do not store what you write or the designs, changes and captions that
              come back, other than in the design you choose to keep, which is saved like any other design. On our side
              we keep only a count of the AI credits each account uses each month, so we can apply the monthly
              allowance. We do not log what you write.
            </p>
            <p>
              <strong>Where.</strong> Anthropic processes the data in the United States. We rely on standard
              contractual clauses for this transfer.
            </p>
            <p>
              <strong>Your choices.</strong> You can use {BRAND.name} fully without these features. Deleting your
              account deletes your credit counts with it.
            </p>
          </>
        ),
      },
      {
        id: 'subtitles',
        title: 'Subtitles',
        body: (
          <>
            <p>
              <strong>Add subtitles</strong> writes out the words said in a video design, so they can be shown on the
              video. It is off unless you choose to use it, and you need an account to use it.
            </p>
            <p>
              <strong>Who provides it.</strong> Cloudflare, Inc., which already hosts {BRAND.name}, runs the speech
              recognition model on its network (Workers AI). Cloudflare acts as our processor.
            </p>
            <p>
              <strong>What we send.</strong> Only the sound of the clip you choose: the sound of one video, or one sound
              file of yours, in your design. It is made into a plain, low-quality recording of that sound alone in your
              browser before it is sent. We send nothing else from your design, and never your name, your email address
              or your account details. If people can be heard in the clip, what they say is sent; only use it for clips
              you have the right to use.
            </p>
            <p>
              <strong>What Cloudflare does with it.</strong> It turns the sound into words with timings and sends them
              straight back. Under its Workers AI terms, Cloudflare does not keep the sound or the words, and does not
              use them to train models.
            </p>
            <p>
              <strong>What we keep.</strong> We do not store or log the sound or the words that come back. The words
              become part of your design, saved like any other part of it, and you can change or delete them. On our
              side we keep only a count of the AI credits each account uses each month.
            </p>
            <p>
              <strong>Where.</strong> Cloudflare runs the model in its own data centres, which may be outside Nigeria.
              We rely on Cloudflare&apos;s data processing addendum and its transfer terms for this.
            </p>
            <p>
              <strong>Your choices.</strong> You can type subtitles yourself, or use {BRAND.name} fully without them.
              You can turn subtitles off or remove them from a design at any time.
            </p>
          </>
        ),
      },
      {
        id: 'bases',
        title: 'Why we use it, and our legal reasons',
        body: (
          <>
            <p>
              Data protection law asks us to give a lawful basis (a legal reason) for each use of personal data. These
              are ours.
            </p>
            <Table
              caption="What we use, why, and the lawful basis"
              head={['Data', 'Why we use it', 'Lawful basis']}
              rows={[
                ['Technical details (IP address, browser)', 'To deliver the site and keep it secure', 'Our legitimate interest in running a safe website'],
                ['Email address and name', 'To create your account and sign you in', 'To perform our contract with you'],
                ['Passkeys and sign-in records', 'To sign you in and spot misuse of your account', 'Contract, and our legitimate interest in security'],
                ['Plan, trial and order details', 'To give you the plan you chose and to bill you', 'Contract'],
                ['Projects, photos, videos and sounds saved to your account', 'To keep your work in your account and open it on your other devices', 'To perform our contract with you'],
                ['Team messages', 'To carry your messages to the people on your team you wrote to, and to tell you about unread ones', 'To perform our contract with the team’s owner and with you'],
                ['What you send to the AI features', 'To make the designs, changes, captions and subtitles you ask for', 'To perform our contract with you'],
                ['Comments on team designs', 'To show your comments, and the files on them, to your team on that design, and to tell the people you mention', 'To perform our contract with the team’s owner and with you'],
                ['Order and payment records', 'To keep accounts for tax', 'Legal obligation'],
                ['Account and service emails', 'To tell you about your account, your trial and changes to these terms', 'Contract, and our legitimate interest'],
                ['Marketing emails', 'Only if you tick a box to ask for them. Today we send none.', 'Your consent, which you can withdraw at any time'],
                ['Messages you send us', 'To answer you', 'Legitimate interest, or a legal obligation for rights requests'],
              ]}
            />
            <p>
              In Canada and Quebec, we rely on your consent, which you give when you create an account and which you can
              withdraw. In Nigeria, the Nigeria Data Protection Act 2023 (NDPA) uses the same kinds of lawful basis as above.
            </p>
          </>
        ),
      },
      {
        id: 'keep',
        title: 'How long we keep it',
        body: (
          <Table
            caption="How long we keep each kind of data"
            head={['Data', 'How long']}
            rows={[
              ['Your projects and photos on your device', 'For as long as you keep them on that device.'],
              ['Projects and media saved to your account', 'Until you delete the project or your account. We keep the latest 5 versions of each project on Free and 30 on Pro and Team, and delete older ones as new ones are saved. A file no saved version uses is deleted within an hour. Deleting your account deletes them all straight away.'],
              ['Technical details in our host’s logs', 'A short time, normally no more than 30 days, unless needed to look into an attack.'],
              ['Account details', 'While your account is open. We delete them within 30 days after you close it.'],
              ['Sign-in records', 'Up to 12 months.'],
              ['Team messages', 'While the team exists. A message you delete is removed straight away and shows as “Message deleted”. When a group is deleted, its messages are deleted with it. If you leave the team, what you wrote stays for the others, under your name. If you delete your account, the words of your messages are removed and they show as from “Deleted account”, and we delete your read markers and email settings.'],
              ['Files attached to messages and comments', 'While the message or comment exists. When it, its design or your account is deleted, its files are deleted within a day. A file attached but never sent is deleted within a day.'],
              ['Files stored online after a trial ends', 'Kept for 30 days after the trial lapses, then deleted. We warn you by email 7 days and 1 day before.'],
              ['Orders and payment records', '6 years after the order, because tax law requires it.'],
              ['Messages to us', 'Up to 2 years after we last reply, unless the law needs us to keep them longer.'],
            ]}
          />
        ),
      },
      {
        id: 'processors',
        title: 'Who helps us',
        body: (
          <>
            <p>
              We use a few companies to run the service. They act on our instructions (they are our
              &ldquo;processors&rdquo;) and may not use your data for their own purposes. We do not sell your data.
            </p>
            <Table
              caption="The companies that help us run the service"
              head={['Company', 'What it does', 'What it receives']}
              rows={[
                ['Cloudflare', 'Hosts the site, runs our server and database (D1), stores the projects and media saved to accounts (R2), runs the Turnstile security check when you ask for a sign-in code, and writes out subtitles when you ask for them (Workers AI)', 'Technical details; account, plan and order details; projects and media saved to accounts; the sound of a clip you choose to subtitle'],
                ['Anthropic', 'Runs the AI model behind Describe your design, Change it by asking and Write a caption, when you use them', 'Only what each feature needs, as set out above. Never your photos, videos, logo, sound, name, email address or account details.'],
                ['Resend', 'Sends sign-in codes and account emails', 'Your email address and the message'],
                ['Google', 'Lets you sign in with your Google account, if you choose to', 'What Google needs to sign you in. Google’s own privacy policy also applies.'],
                ['ExchangeRate-API (open.er-api.com)', 'Gives daily currency rates for showing prices, when paid plans are offered', 'Nothing about you. Our server asks for the rates, not your browser.'],
              ]}
            />
          </>
        ),
      },
      {
        id: 'transfers',
        title: 'Sending data to other countries',
        body: (
          <>
            <p>
              We work across Canada, the UK and Nigeria, and the companies that help us run servers in many countries,
              including the United States. So your data may be handled outside the country you live in.
            </p>
            <p>
              When that happens we use the protections the law asks for. These include the UK&apos;s International Data
              Transfer Agreement, the EU&apos;s Standard Contractual Clauses, adequacy decisions (where a government has
              found another country&apos;s protection good enough), and contract terms that give the same protection as
              the NDPA and Canadian law. You can ask us for a copy of the safeguards that apply.
            </p>
          </>
        ),
      },
      {
        id: 'rights',
        title: 'Your rights',
        body: (
          <>
            <p>Depending on where you live, you have the right to:</p>
            <ul>
              <li>ask for a copy of the personal data we hold about you;</li>
              <li>ask us to correct it if it is wrong;</li>
              <li>ask us to delete it;</li>
              <li>ask us to limit how we use it, or object to how we use it;</li>
              <li>ask for your data in a format you can take elsewhere;</li>
              <li>withdraw your consent at any time, where we rely on it;</li>
              <li>not be subject to decisions made only by a computer that have a serious effect on you. We make no such decisions.</li>
            </ul>
            <p>
              If you have no account, we hold no personal data about you beyond our host&apos;s short-lived logs. Your work
              is on your own device, where you can delete it at any time by clearing the site&apos;s data in your browser.
              If you have an account, you can delete a design from your account on the Designs page: choose Move to Bin, then
              Delete forever in the Bin, or leave it in the Bin and it is deleted for good after 30 days. You can delete the account
              itself from the account menu. Deleting the account deletes every design, version and file saved
              to it at the same time; copies on your devices stay there.
            </p>
            <p>
              To use a right, contact us using the details below. We may need to check who you are first. We will reply
              within one month (within 30 days in Canada and Quebec). It is free, unless a request is clearly
              unreasonable.
            </p>
            <ContactLine company={company} subject="Privacy request" />
          </>
        ),
      },
      {
        id: 'complain',
        title: 'How to complain',
        body: (
          <>
            <p>Please contact us first, so we can try to put things right. You can also complain to a regulator:</p>
            <ul>
              <li><strong>United Kingdom:</strong> the Information Commissioner&apos;s Office (ICO), at ico.org.uk.</li>
              <li><strong>Canada:</strong> the Office of the Privacy Commissioner of Canada (OPC), at priv.gc.ca.</li>
              <li><strong>Quebec:</strong> the Commission d&apos;accès à l&apos;information (CAI), at cai.gouv.qc.ca.</li>
              <li><strong>Nigeria:</strong> the Nigeria Data Protection Commission (NDPC), at ndpc.gov.ng.</li>
              <li><strong>European Union:</strong> the data protection authority in the country where you live or work.</li>
            </ul>
          </>
        ),
      },
      {
        id: 'children',
        title: 'Children',
        body: (
          <>
            <p>
              {BRAND.name} is not made for children under 13. Where local law sets a higher age, such as 16 in some
              EU countries, it is not made for children under that age either.
            </p>
            <p>
              We do not knowingly create an account for a child under these ages. In Quebec a child under 14, and in
              Nigeria a child under 18, needs a parent or guardian&apos;s consent. If you think a
              child has given us personal data, please contact us and we will delete it.
            </p>
          </>
        ),
      },
      {
        id: 'security',
        title: 'Keeping your data safe',
        body: (
          <p>
            The site is only served over a secure connection (HTTPS). Its security settings block scripts from other
            websites, apart from Cloudflare&apos;s security check. Sign-in codes are stored only in a scrambled (hashed)
            form, there are no passwords to steal, and sign-in cookies cannot be read by scripts on the page. No system is perfectly
            secure, but we will tell you and the regulators about a serious breach as the law requires.
          </p>
        ),
      },
      {
        id: 'laws',
        title: 'The laws this policy follows',
        body: (
          <ul>
            <li><strong>United Kingdom:</strong> the UK General Data Protection Regulation (UK GDPR), the Data Protection Act 2018, and the Privacy and Electronic Communications Regulations (PECR), which cover cookies, device storage and marketing emails.</li>
            <li><strong>European Union:</strong> the General Data Protection Regulation (EU GDPR), for visitors in the EU.</li>
            <li><strong>Canada:</strong> the Personal Information Protection and Electronic Documents Act (PIPEDA).</li>
            <li><strong>Quebec:</strong> the Act respecting the protection of personal information in the private sector, as changed by Law 25.</li>
            <li><strong>Nigeria:</strong> the Nigeria Data Protection Act 2023 (NDPA).</li>
          </ul>
        ),
      },
      {
        id: 'changes',
        title: 'Changes to this policy',
        body: (
          <p>
            We will update this page when the service changes, for example when paid plans are offered. The date at the top shows
            the last change. If a change matters to you and you have an account, we will tell you by email before it
            takes effect.
          </p>
        ),
      },
    ],
  };
}
