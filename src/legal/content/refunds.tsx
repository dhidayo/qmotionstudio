import type { Company } from '../company';
import type { LegalDoc } from '../LegalLayout';
import { LEGAL_PAGES } from '../pages';
import { ContactLine } from '../parts';
import { BRAND } from '@/brand';

/**
 * The refund and cancellation policy (D-194), for when paid plans are
 * offered: the UK's 14-day right to cancel a digital service, cancelling a
 * subscription, the free trial, refunds when the service fails, manual
 * payments, and the points of Canadian and Nigerian consumer law that apply.
 */
export function refundsDoc(company: Company): LegalDoc {
  const info = LEGAL_PAGES.find((page) => page.id === 'refunds');
  if (!info) throw new Error('The refunds page is missing from LEGAL_PAGES.');
  return {
    info,
    summary: [
      `Today ${BRAND.name} is free, so there is nothing to refund. This policy applies when paid plans are offered.`,
      'You can cancel a plan at any time. It stays active until the end of the period you paid for.',
      'In the UK and the EU you can cancel within 14 days of buying. If you asked us to start at once, you pay only for the days you used.',
      'The 7-day Pro trial takes no card, so it costs nothing and there is nothing to refund.',
    ],
    sections: [
      {
        id: 'when',
        title: 'When this policy applies',
        body: (
          <p>
            Today the studio is free to use and we take no payments. This policy applies when paid plans are offered:
            Pro, Team plans and any extras. It sits alongside our <a href="/terms">terms and conditions</a>.
          </p>
        ),
      },
      {
        id: 'fourteen',
        title: 'Your 14-day right to cancel',
        body: (
          <>
            <p>
              If you are a consumer in the UK or the EU, you can cancel a new plan within 14 days of the day you bought
              it, for any reason. This is your legal right to cancel a contract for a digital service made online.
            </p>
            <p>
              A plan is a service that starts when you ask. When you order, we will ask you to confirm that you want your
              plan to start straight away, and that you understand what happens if you cancel. If you do, and then cancel
              within the 14 days, we refund what you paid minus a fair amount for the days you had the plan. For example,
              if you cancel a monthly plan after 3 days, you pay for 3 days.
            </p>
            <p>
              If you do not ask us to start straight away, your plan starts when the 14 days end, and a cancellation in
              that time gets a full refund.
            </p>
          </>
        ),
      },
      {
        id: 'cancel',
        title: 'Cancelling a plan',
        body: (
          <p>
            You can cancel a monthly or yearly plan at any time, from your account or by contacting us. It will not renew,
            and it stays active until the end of the period you have already paid for. After that, your account moves to
            the Free plan. We do not give refunds for the rest of a period you cancel part way through, except as this
            policy or the law says.
          </p>
        ),
      },
      {
        id: 'trial',
        title: 'The free Pro trial',
        body: (
          <p>
            The Pro trial lasts 7 days. We take no card and no payment for it, so there is nothing to refund. It ends by
            itself and your account goes back to the Free plan. Files stored online beyond the Free plan&apos;s limit are
            kept for 30 days after the trial ends, then deleted. We warn you by email 7 days and 1 day before.
          </p>
        ),
      },
      {
        id: 'fails',
        title: 'If the service does not work',
        body: (
          <p>
            If a paid plan does not work as described, please tell us. We will try to fix it. If we cannot fix it within
            a reasonable time, or if a paid feature is not available for a long period, we will give you a pro-rata refund
            (a refund for the days affected) or a credit, whichever you prefer. Your legal rights as a consumer, including
            the right to a repair, a replacement or a price reduction for faulty digital content, are not affected.
          </p>
        ),
      },
      {
        id: 'manual',
        title: 'Orders paid by bank transfer or by hand',
        body: (
          <p>
            Until online payment is available, orders may be paid by bank transfer or another method we confirm by hand.
            We refund these the same way you paid, to the same account, unless we agree another way with you. We aim to
            refund within 14 days of agreeing a refund. Your bank may take a few more days to show it.
          </p>
        ),
      },
      {
        id: 'currency',
        title: 'Prices and currencies',
        body: (
          <p>
            Prices are set in US dollars. Other currencies on the site are estimates at the day&apos;s rate. When you
            order, the rate is fixed for 24 hours. A refund is for the amount you paid, in the currency you paid in. We
            cannot cover changes in exchange rates or fees your bank charges.
          </p>
        ),
      },
      {
        id: 'ask',
        title: 'How to ask for a refund or cancel',
        body: (
          <>
            <p>
              Contact us with your email address, the order and the reason, if you want to give one. You do not need a
              reason to cancel within 14 days. You can also use the model cancellation form from UK law, but you do not
              have to.
            </p>
            <ContactLine company={company} subject="Refund or cancellation" />
            <p>We will confirm that we have your request, and refund without undue delay, at the latest within 14 days.</p>
          </>
        ),
      },
      {
        id: 'canada',
        title: 'If you live in Canada',
        body: (
          <p>
            Provincial consumer protection laws apply to online contracts. They give you rights to clear information
            before you buy, to a copy of the contract, and to cancel in some cases, for example if we did not give you
            the information the law requires or did not deliver the service. In Quebec, the Consumer Protection Act also
            applies, and we will not charge you for a renewal without telling you first. Nothing in this policy limits
            those rights.
          </p>
        ),
      },
      {
        id: 'nigeria',
        title: 'If you live in Nigeria',
        body: (
          <p>
            The Federal Competition and Consumer Protection Act 2018 gives you the right to services that match their
            description and are of a reasonable quality, and to a remedy, such as a refund, if they are not. You can also
            complain to the Federal Competition and Consumer Protection Commission (FCCPC). Nothing in this policy limits
            those rights.
          </p>
        ),
      },
    ],
  };
}
