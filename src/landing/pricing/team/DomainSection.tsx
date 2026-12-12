import { useId, useState } from 'react';
import {
  claimTeamDomain, removeTeamDomain, setTeamDomainLock, verifyTeamDomain,
  type DomainSetup, type Result, type Team, type TeamAnswer,
} from '@/orders/api';
import { day } from './shared';

/**
 * The company domain (D-201), the team owner's only: claim the owner's own
 * email domain, prove it with a DNS record, and keep members on it on the
 * team. Its own section of the team console (D-204).
 */

/** Copies `text`, and says so for a screen reader too. */
function CopyButton({ text, what }: { readonly text: string; readonly what: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="ui-btn ui-btn--secondary ui-btn--sm"
      aria-label={copied ? `${what} copied` : `Copy the ${what}`}
      onClick={() => {
        try {
          void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => { setCopied(false); }, 2000); }, () => undefined);
        } catch {
          // No clipboard here (an insecure page): the text is on the page to select.
        }
      }}
    >{copied ? 'Copied' : 'Copy'}</button>
  );
}

export function DomainCard({ team, setup, onChange }: { readonly team: Team; readonly setup: DomainSetup; readonly onChange: (data: TeamAnswer) => void }): React.JSX.Element {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ readonly text: string; readonly bad: boolean } | null>(null);
  const domain = team.domain;

  const act = async (run: () => Promise<Result<TeamAnswer>>, done: string): Promise<void> => {
    setBusy(true);
    setSaid(null);
    const result = await run();
    setBusy(false);
    if (!result.ok) { setSaid({ text: result.message, bad: true }); return; }
    onChange(result.data);
    setSaid({ text: done, bad: false });
  };

  const locked = team.members.filter((m) => m.locked).length;

  return (
    <div>
      <section className="of-card of-domain" aria-labelledby={`${id}-title`} data-team-domain>
        <h3 id={`${id}-title`} className="of-legend">Your company domain</h3>
        {setup.ownDomain === null || setup.publicProvider ? (
          <p className="of-hint" data-domain-unavailable>
            {setup.ownDomain === null
              ? 'Your sign-in address has no domain we can read.'
              : `You sign in with a ${setup.ownDomain} address, which is a public email provider, so there is no company domain to claim. To use this, the team owner needs to sign in with a work address, such as name@yourcompany.com.`}
          </p>
        ) : domain === null ? (
          <>
            <p className="of-hint">
              You sign in with an address at <strong>{setup.ownDomain}</strong>. Claim it as your company domain, prove it is yours with a DNS record,
              and you can then keep people with {setup.ownDomain} addresses on this team, so they cannot leave it themselves.
            </p>
            <button type="button" className="ui-btn ui-btn--primary mt-3" disabled={busy} data-claim-domain
              onClick={() => { void act(claimTeamDomain, `${setup.ownDomain ?? ''} is claimed. Add the DNS record below, then verify it.`); }}>Claim {setup.ownDomain}</button>
          </>
        ) : domain.verifiedAt === null ? (
          <>
            <p className="of-hint">
              To prove <strong>{domain.domain}</strong> is yours, add this TXT record where your domain’s DNS is managed (your domain registrar or host), then press Verify.
              DNS changes can take up to an hour to appear.
            </p>
            {setup.record !== null && (
              <dl className="of-record" data-domain-record>
                <div><dt>Type</dt><dd><code>TXT</code></dd></div>
                <div><dt>Name</dt><dd><code data-record-name>{setup.record.name}</code><CopyButton text={setup.record.name} what="record name" /></dd></div>
                <div><dt>Value</dt><dd><code data-record-value>{setup.record.value}</code><CopyButton text={setup.record.value} what="record value" /></dd></div>
              </dl>
            )}
            <div className="of-ask-actions mt-3">
              <button type="button" className="ui-btn ui-btn--primary" disabled={busy} data-verify-domain
                onClick={() => { void act(verifyTeamDomain, `${domain.domain} is verified.`); }}>Verify</button>
              <button type="button" className="ui-btn ui-btn--secondary" disabled={busy} data-remove-domain
                onClick={() => { void act(removeTeamDomain, 'The domain claim has been removed.'); }}>Remove the claim</button>
            </div>
          </>
        ) : (
          <>
            <p className="of-hint" data-domain-verified>
              <strong>{domain.domain}</strong> is verified as your company domain, since {day.format(domain.verifiedAt)}.
            </p>
            <div className="of-switch-row mt-3">
              <input
                id={`${id}-lock`}
                type="checkbox"
                role="switch"
                className="of-switch"
                checked={domain.lockMembers}
                disabled={busy}
                aria-describedby={`${id}-lock-hint`}
                data-domain-lock
                onChange={(e) => {
                  const lock = e.target.checked;
                  void act(() => setTeamDomainLock(lock), lock ? `People with @${domain.domain} addresses are kept on the team.` : `People with @${domain.domain} addresses can leave the team again.`);
                }}
              />
              <label htmlFor={`${id}-lock`}>Keep members with @{domain.domain} addresses on this team</label>
            </div>
            <p id={`${id}-lock-hint`} className="of-hint mt-3">
              While this is on, they cannot leave the team themselves; you and your admins can still remove them. Members on other domains can always leave.
              Turning this off, or the team plan ending, frees them.
              {domain.lockMembers && ` ${locked} ${locked === 1 ? 'member is' : 'members are'} kept on now.`}
            </p>
            <button type="button" className="ui-btn ui-btn--secondary mt-3" disabled={busy} data-remove-domain
              onClick={() => {
                if (!window.confirm(`Remove ${domain.domain} as your company domain? Members on it will be able to leave, and you would need to verify it again to keep them on.`)) return;
                void act(removeTeamDomain, 'The company domain has been removed.');
              }}>Remove the domain</button>
          </>
        )}
        <p className={`of-status mt-3${said?.bad === true ? ' of-error' : ''}`} role="status" data-domain-status>{said?.text ?? ''}</p>
      </section>
    </div>
  );
}

