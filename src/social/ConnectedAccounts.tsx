import { BRAND } from '@/brand';
import { useEffect, useId, useState } from 'react';
import { connect, connectedAccounts, disconnect, socialStatus } from './api';
import { PLATFORMS, type PlatformId, type SocialAccount } from './rules';

/**
 * "Connected accounts" on the account page (D-226). Shows nothing at all
 * unless the server says posting to social media is on for this person
 * (`/api/social/status` answers 404 otherwise), so while it is switched off
 * the page is exactly as before.
 *
 * Connecting is the person's own choice, one platform at a time; the app
 * keeps only what posting needs, and disconnecting withdraws its access where
 * the platform allows and deletes what it kept.
 */

const RETURNED: Readonly<Record<string, { text: string; bad: boolean }>> = {
  connected: { text: 'Your account is connected.', bad: false },
  cancelled: { text: 'Nothing was connected.', bad: false },
  failed: { text: 'That account could not be connected. Try again.', bad: true },
  'no-pages': { text: 'No Facebook Pages were chosen. Connect again and choose a Page you manage.', bad: true },
  'no-channel': { text: 'That Google account has no YouTube channel yet. Make one on YouTube, then connect again.', bad: true },
};

export function ConnectedAccounts(): React.JSX.Element | null {
  const id = useId();
  const [platforms, setPlatforms] = useState<readonly PlatformId[] | null>(null);
  const [accounts, setAccounts] = useState<readonly SocialAccount[]>([]);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);

  useEffect(() => {
    const page = { live: true };
    // A call, not a read, so the check after each wait is not taken as already answered.
    const gone = (): boolean => !page.live;
    void socialStatus().then(async (status) => {
      if (gone() || status === null) return;
      const list = await connectedAccounts();
      if (gone()) return;
      setPlatforms(status.platforms);
      if (list.ok) setAccounts(list.data);
      // Back from a platform: say how it went once, then tidy the address.
      const params = new URLSearchParams(location.search);
      const outcome = params.get('social');
      if (outcome !== null) {
        setSaid(RETURNED[outcome] ?? null);
        params.delete('social');
        const query = params.toString();
        history.replaceState(history.state, '', `${location.pathname}${query === '' ? '' : `?${query}`}${location.hash}`);
      }
    });
    return () => { page.live = false; };
  }, []);

  if (platforms === null) return null;

  const remove = async (account: SocialAccount): Promise<void> => {
    setBusy(true);
    setSaid(null);
    const result = await disconnect(account.id);
    setBusy(false);
    if (!result.ok) { setSaid({ text: result.message, bad: true }); return; }
    setAccounts((list) => list.filter((a) => a.id !== account.id));
    const name = PLATFORMS[account.platform].name;
    setSaid({
      text: result.data.revoked
        ? `${account.name} is disconnected, and ${BRAND.name}'s access at ${name} has been withdrawn.`
        : `${account.name} is disconnected. To finish, remove ${BRAND.name} in your ${name} settings.`,
      bad: false,
    });
  };

  const add = async (platform: PlatformId): Promise<void> => {
    setBusy(true);
    setSaid(null);
    const result = await connect(platform);
    // On success the browser is already on its way to the platform.
    if (result !== null) { setBusy(false); setSaid({ text: result.message, bad: true }); }
  };

  return (
    <section id="connected-accounts" className="of-card mt-6" aria-labelledby={`${id}-title`} data-social-accounts>
      <h2 id={`${id}-title`} className="of-legend">Connected accounts</h2>
      <p className="of-hint">
        Connect an account to post your designs to it straight from {BRAND.name}. {BRAND.name} keeps only what posting needs, and nothing is posted unless you ask.
      </p>
      {accounts.length > 0 && (
        <ul className="mt-3" data-social-list>
          {accounts.map((account) => (
            <li key={account.id} className="of-ask-actions mt-2" data-social-account={account.platform}>
              <span>{PLATFORMS[account.platform].name}: {account.name}</span>
              <button type="button" className="ui-btn ui-btn--secondary" disabled={busy} onClick={() => { void remove(account); }}>
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="of-ask-actions mt-4">
        {platforms.map((platform) => (
          <button key={platform} type="button" className="ui-btn ui-btn--secondary" disabled={busy} data-social-connect={platform} onClick={() => { void add(platform); }}>
            Connect {PLATFORMS[platform].name}
          </button>
        ))}
      </div>
      <p className={`of-status mt-3${said?.bad === true ? ' of-error' : ''}`} role="status" data-social-status>{said?.text ?? ''}</p>
    </section>
  );
}
