import type { Company } from '../company';
import type { LegalDoc } from '../LegalLayout';
import { LEGAL_PAGES } from '../pages';
import { ContactLine, Entities, WhenOffered } from '../parts';
import { BRAND } from '@/brand';

/**
 * The terms and conditions (D-194). Written to stay fair under UK consumer
 * law: they never exclude liability for death, personal injury or fraud,
 * and never take away a consumer's legal rights. Paid-plan clauses say they
 * apply when paid plans are offered.
 */
export function termsDoc(company: Company): LegalDoc {
  const info = LEGAL_PAGES.find((page) => page.id === 'terms');
  if (!info) throw new Error('The terms page is missing from LEGAL_PAGES.');
  return {
    info,
    summary: [
      `You can use ${BRAND.name} to make designs and videos from your own photos. Please use it lawfully and fairly.`,
      'What you make is yours. We take no rights in it beyond what we need to run the service.',
      'The service is still in development. It may change or stop, and work can be lost, so keep your own copies.',
      'Nothing here takes away your legal rights as a consumer.',
    ],
    sections: [
      {
        id: 'about',
        title: 'About these terms',
        body: (
          <>
            <p>
              These terms are an agreement between you and the company that runs {BRAND.name} in your country. By
              using the site you agree to them. If you do not agree, please do not use the site.
            </p>
            <Entities company={company} />
            <p>
              Please also read our <a href="/privacy">privacy policy</a>, our <a href="/cookies">cookie and storage
              policy</a> and, when paid plans are offered, our <a href="/refunds">refund and cancellation policy</a>.
            </p>
          </>
        ),
      },
      {
        id: 'service',
        title: 'The service',
        body: (
          <>
            <p>
              {BRAND.name} lets you pick a design, add your photos and export a picture or a video. It runs in your
              browser and keeps your work on your device.
            </p>
            <p>
              The service is in development. It is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;. This
              means we do not promise that it will always be available, that it will be free of faults, or that your
              work will never be lost. Features may change, move to a paid plan or be removed. Browsers can clear stored
              data, so please export and back up anything you want to keep.
            </p>
            <p>
              This does not affect your legal rights. If you are a consumer and you pay us for a plan, the service must
              still be as described, fit for purpose and provided with reasonable care and skill.
            </p>
          </>
        ),
      },
      {
        id: 'use',
        title: 'Using the service fairly',
        body: (
          <>
            <p>You agree not to use {BRAND.name} to:</p>
            <ul>
              <li>break any law, or help anyone else break one;</li>
              <li>use photos, music, logos or other material you do not have the right to use;</li>
              <li>make content that is hateful, harassing, sexual content involving anyone under 18, or that threatens or deceives people;</li>
              <li>pretend to be someone else, or make false or misleading adverts;</li>
              <li>break, overload or get round the security of the site, or copy its code to make a competing product;</li>
              <li>run automated tools against the site in a way that harms it or other people using it.</li>
            </ul>
          </>
        ),
      },
      {
        id: 'content',
        title: 'Your content',
        body: (
          <>
            <p>
              You keep all rights in the photos, videos, words and other material you add, and in what you make with
              them. You are responsible for having the right to use what you add.
            </p>
            <p>
              Signed out, your content stays on your device, so we never receive it. When you are signed in, your
              projects and the files in them are saved to your account, and you give us a limited licence (permission)
              to store, copy and process your content only so we can run the service for you, for example to save your
              files and show them back to you on your other devices. This permission ends
              when you delete the content or close your account, except for copies in backups, which we delete within a
              reasonable time. We do not use your content to advertise or to train software.
            </p>
          </>
        ),
      },
      {
        id: 'templates',
        title: 'Our designs, samples and sounds',
        body: (
          <>
            <p>
              The designs, sample photos, sounds, stickers and other material in the studio belong to us or to those who
              licensed them to us. You may use them inside the designs and videos you make with the studio, for personal
              or business use, including posts, adverts and client work.
            </p>
            <p>
              You may not sell or share them on their own, for example as a template pack, a stock photo or a sound
              library, or claim them as your own work. The sample people in our photos are not real people, so please do
              not present them as real customers, staff or reviews.
            </p>
            <p>
              Some designs are made for particular social networks. Those networks&apos; names belong to their owners,
              and we are not connected with them or approved by them.
            </p>
          </>
        ),
      },
      {
        id: 'ai',
        title: 'AI features',
        body: (
          <>
            <p>
              <strong>Optional and as is.</strong> Describe your design, Change it by asking, Write a caption and Add
              subtitles are optional. Their suggestions are made by an AI model and can be wrong, unsuitable or similar
              to what others receive. Subtitles can mishear words, names and languages; read them through before you
              publish. Check everything, including spelling, prices, dates and claims, before you publish it. You are
              responsible for what you publish.
            </p>
            <p>
              <strong>What you own.</strong> As between you and us, you own what you write and, to the extent the law
              allows, the designs and captions made for you. The templates, artwork, fonts, music and other parts of{' '}
              {BRAND.name} that the designs are built from stay ours or our licensors&apos; and are licensed to you as
              for any other design under these terms. Because suggestions can be similar for different people, we
              cannot promise that a suggestion is unique to you.
            </p>
            <p>
              <strong>Credits.</strong> Each plan includes a number of AI credits each calendar month (UTC): currently
              30 on Free and 75 on Pro; on Team, 75 for each seat, shared by the team. Describe your design uses 10
              credits, Change it by asking uses 3, Write a caption uses 1, and Add subtitles uses 1 for each started
              minute of sound written out. Credits that are not used do not carry over and have no cash value. When the
              AI service cannot be reached or is too busy to answer, no credits are used. Once it has answered, the
              request uses its credits, including when we cannot make designs or a change from its answer, and when the
              AI declines the request as not allowed. We may change the numbers with notice.
            </p>
            <p><strong>What is not allowed.</strong> Do not use the AI features to make:</p>
            <ul>
              <li>scams, fake giveaways or prizes, get-rich-quick or investment schemes;</li>
              <li>
                content that pretends to be another business, brand, organisation or person, or that asks people for
                passwords, PINs or payment details under false pretences;
              </li>
              <li>adverts for counterfeit or illegal goods or services;</li>
              <li>fake reviews or testimonials;</li>
              <li>
                sexual content, content that sexualises minors, or content that harasses, threatens or promotes hatred
                against anyone;
              </li>
              <li>anything else that breaks the law or Anthropic&apos;s usage policy.</li>
            </ul>
            <p>
              Do not try to get the AI to ignore its instructions or reveal them, or use the features to build a
              competing service. We may decline requests, limit use, or suspend the features for an account that breaks
              these rules.
            </p>
            <p>
              <strong>No guarantee of availability.</strong> We may change, limit or stop the AI features, or change
              the provider, at any time.
            </p>
            <p>
              Our <a href="/privacy#ai-features">privacy policy</a> explains what the AI features send and to whom.
            </p>
          </>
        ),
      },
      {
        id: 'plans',
        title: 'Plans, trials and payment',
        body: (
          <>
            <p>Today the studio is free to use. A Free and Pro switch in the account menu is for testing only.</p>
            <WhenOffered>
              The plans, their prices and what each includes will be shown on the site before you order. Prices are
              set in US dollars; any other currency shown is an estimate. A Pro trial lasts 7 days, needs no card and
              ends by itself; we will never charge you for it. A paid plan renews until you cancel it, and you can
              cancel at any time. Our <a href="/refunds">refund and cancellation policy</a> explains your right to
              cancel and how refunds work.
            </WhenOffered>
          </>
        ),
      },
      {
        id: 'liability',
        title: 'Our responsibility to you',
        body: (
          <>
            <p>
              Nothing in these terms limits or excludes our liability for death or personal injury caused by our
              negligence, for fraud or fraudulent misrepresentation, or for anything else that the law does not allow us
              to limit. Nothing in these terms affects your legal rights as a consumer.
            </p>
            <p>
              We are responsible for loss or damage you suffer that is a foreseeable result of us breaking these terms
              or failing to use reasonable care and skill. Loss is foreseeable if it is obvious it would happen, or if
              we both knew it might happen when you started using the service.
            </p>
            <p>
              We are not responsible for loss that was not foreseeable, for loss caused by events outside our reasonable
              control, or for the loss of work that you could have avoided by keeping a copy, as we ask you to.
            </p>
            <p>
              If you use the service for a business, we are not liable to you for loss of profit, loss of business or
              loss of business opportunity. Our total liability to a business user is limited to the amount the business
              paid us in the 12 months before the claim, or 100 US dollars if that is more.
            </p>
          </>
        ),
      },
      {
        id: 'ending',
        title: 'Ending the agreement',
        body: (
          <>
            <p>
              You can stop using the service at any time. Your work stays on your device until you delete it. Deleting
              your account deletes the projects and files saved to it.
            </p>
            <p>
              We may suspend or end your use of the service if you seriously or repeatedly break these terms, or if the
              law requires it. Where we can, we will warn you first and give you time to export your work. When paid
              plans are offered, if we end a paid plan without good reason we will refund the unused part.
            </p>
            <p>
              We may also stop offering the service. If we do, we will give you reasonable notice where we can, so you
              can export your work.
            </p>
          </>
        ),
      },
      {
        id: 'changes',
        title: 'Changes to these terms',
        body: (
          <p>
            We may change these terms, for example when accounts or paid plans are offered, or when the law changes. The
            date at the top shows the last change. If you have an account, we will tell you about important changes
            before they take effect. If you do not agree with a change to a paid plan, you can cancel before it applies.
          </p>
        ),
      },
      {
        id: 'law',
        title: 'Which law applies',
        body: (
          <>
            <p>
              These terms are governed by the law of the country where you live, if you live in the United Kingdom,
              Canada or Nigeria. In the UK, if you live in Scotland or Northern Ireland, you can bring a claim there.
            </p>
            <p>
              If you live anywhere else, these terms are governed by the law of England and Wales, and the courts of
              England and Wales can hear disputes. If you are a consumer, you still keep the protection of the
              mandatory laws of the country where you live, and you can bring a claim in your local courts.
            </p>
          </>
        ),
      },
      {
        id: 'contact',
        title: 'Contact us',
        body: <ContactLine company={company} subject="Terms" lead="If you have a question or a complaint, email us at" />,
      },
    ],
  };
}
