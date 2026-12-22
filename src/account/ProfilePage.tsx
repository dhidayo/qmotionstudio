import { useEffect, useId, useRef, useState } from 'react';
import { BRAND } from '@/brand';
import { Footer } from '@/landing/Landing';
import { SiteHeader } from '@/landing/pricing/SiteHeader';
import '@/landing/landing.css';
import '@/landing/pricing/pricing.css';
import '@/landing/pricing/order.css';
import './profile.css';
import { updateAccount, useAccount, type Account } from './account';
import { Avatar } from './Avatar';
import { requestSignIn } from './signIn';
import { ConnectedAccounts } from '@/social/ConnectedAccounts';
import { avatarFromFile, pictureSource, removeAvatar, saveName, uploadAvatar } from './profileApi';
import { AVATAR_URL_PATTERN, NAME_MAX, checkName } from './profileRules';

/**
 * `/account`: the profile (D-204).
 *
 * The owner: people need a place to change their name and their picture.
 * The name shows on the account button (its first word), to the team, in
 * comments and in emails to the team. The picture is uploaded, replaced or
 * removed here; until there is one, the avatar is the person's initials on a
 * calm colour of their own (src/account/identity.ts). The browser cuts the
 * chosen picture to a 256 by 256 square before sending it, so the upload is
 * small whatever the camera made.
 *
 * Someone who signed in with Google and had no picture of their own gets a
 * copy of their Google picture, kept on this site (D-212); the page says so
 * under it, and it is replaced or removed like any other.
 *
 * The email address is shown but cannot be changed: it is how the person
 * signs in and how their team invites them, and the page says so.
 */
export function ProfilePage(): React.JSX.Element {
  useEffect(() => { document.title = `Your profile · ${BRAND.name}`; }, []);
  const state = useAccount();
  return (
    <div className="lp pr" data-profile-page>
      <a href="#main" className="lp-skip">Skip to content</a>
      <SiteHeader page="account" />
      <main id="main" tabIndex={-1}>
        <section className="lp-wrap pr-hero of pf" aria-labelledby="profile-title">
          <p className="lp-eyebrow">Account</p>
          <h1 id="profile-title" className="lp-display lp-display--sm">Your profile</h1>
          {state.status === 'checking' && <p className="of-note" role="status">Loading…</p>}
          {state.status === 'signed-out' && (
            <>
              <p className="lp-lede">Sign in to change your name and picture.</p>
              <button type="button" className="ui-btn ui-btn--primary lp-cta" data-profile-sign-in onClick={() => { void requestSignIn({ returnTo: '/account' }); }}>
                Sign in
              </button>
            </>
          )}
          {state.status === 'signed-in' && <Profile account={state.account} />}
        </section>
      </main>
      <Footer page="account" />
    </div>
  );
}

type Said = { readonly text: string; readonly bad: boolean } | null;

function Profile({ account }: { readonly account: Account }): React.JSX.Element {
  return (
    <>
      <p className="lp-lede">Your name and picture are shown on your account menu, to the people on your team and beside your comments.</p>
      <div className="pf-grid">
        <PictureCard account={account} />
        <div className="pf-stack">
          <NameCard account={account} />
          <EmailCard account={account} />
        </div>
      </div>
      {/* Posting to social media (D-226): draws nothing unless the server says it is on for this person. */}
      <ConnectedAccounts />
    </>
  );
}

function PictureCard({ account }: { readonly account: Account }): React.JSX.Element {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  const uploaded = account.image !== null && AVATAR_URL_PATTERN.test(account.image);
  const [fromGoogle, setFromGoogle] = useState(false);

  useEffect(() => {
    if (!uploaded) { setFromGoogle(false); return; }
    let live = true;
    void pictureSource().then((result) => { if (live) setFromGoogle(result.ok && result.data.picture === 'google'); });
    return () => { live = false; };
  }, [uploaded, account.image]);

  const choose = async (file: File): Promise<void> => {
    setSaid(null);
    if (!file.type.startsWith('image/')) { setSaid({ text: 'Choose a picture: a photo or an image file.', bad: true }); return; }
    setBusy(true);
    let picture: Blob;
    try {
      picture = await avatarFromFile(file);
    } catch {
      setBusy(false);
      setSaid({ text: 'That picture could not be opened. Choose a JPEG, PNG or WebP picture.', bad: true });
      return;
    }
    const result = await uploadAvatar(picture);
    setBusy(false);
    if (!result.ok) { setSaid({ text: result.message, bad: true }); return; }
    updateAccount({ image: result.data.image });
    setSaid({ text: uploaded ? 'Your picture has been replaced.' : 'Your picture has been saved.', bad: false });
  };

  const remove = async (): Promise<void> => {
    setSaid(null);
    setBusy(true);
    const result = await removeAvatar();
    setBusy(false);
    if (!result.ok) { setSaid({ text: result.message, bad: true }); return; }
    updateAccount({ image: null });
    setSaid({ text: 'Your picture has been removed. Your initials show in its place.', bad: false });
  };

  return (
    <section className="of-card pf-picture" aria-labelledby={`${id}-title`} data-profile-picture>
      <h2 id={`${id}-title`} className="of-legend">Your picture</h2>
      <div className="pf-picture-row">
        <Avatar person={account} size={96} />
        <p className="of-hint" id={`${id}-hint`}>
          {fromGoogle ? 'This is your picture.'
            : uploaded ? 'This is the picture you uploaded.' : 'Until you upload a picture, your initials show on a colour of your own.'}
          {' '}Any photo works: it is cut to a square and made small before it is sent.
        </p>
      </div>
      {fromGoogle && (
        <p className="of-hint mt-2" data-profile-picture-source>From your Google account. Upload your own or remove it at any time.</p>
      )}
      <input
        ref={input}
        id={`${id}-file`}
        type="file"
        accept="image/webp,image/png,image/jpeg"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        data-profile-file
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file !== undefined) void choose(file);
        }}
      />
      <div className="of-ask-actions mt-4">
        <button type="button" className="ui-btn ui-btn--primary" disabled={busy} aria-describedby={`${id}-hint`} data-profile-upload onClick={() => { input.current?.click(); }}>
          {busy ? 'Saving…' : uploaded ? 'Replace picture' : 'Upload a picture'}
        </button>
        {uploaded && (
          <button type="button" className="ui-btn ui-btn--secondary" disabled={busy} data-profile-remove onClick={() => { void remove(); }}>
            Remove picture
          </button>
        )}
      </div>
      <p className={`of-status mt-3${said?.bad === true ? ' of-error' : ''}`} role="status" data-profile-picture-status>{said?.text ?? ''}</p>
    </section>
  );
}

function NameCard({ account }: { readonly account: Account }): React.JSX.Element {
  const id = useId();
  const [name, setName] = useState(account.name);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  return (
    <section className="of-card" aria-labelledby={`${id}-title`} data-profile-name-card>
      <h2 id={`${id}-title`} className="of-legend">Your name</h2>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setSaid(null);
          const checked = checkName(name);
          if (!checked.ok) { setError(checked.message); field.current?.focus(); return; }
          setError(null);
          setBusy(true);
          void saveName(checked.name).then((result) => {
            setBusy(false);
            if (!result.ok) { setError(result.message); field.current?.focus(); return; }
            setName(result.data.name);
            updateAccount({ name: result.data.name });
            setSaid('Your name has been saved.');
          });
        }}
      >
        <div className="of-field">
          <label htmlFor={`${id}-name`}>Name</label>
          <input
            ref={field}
            id={`${id}-name`}
            className="ui-field of-input"
            type="text"
            autoComplete="name"
            maxLength={NAME_MAX * 2}
            value={name}
            onChange={(event) => { setName(event.target.value); setError(null); setSaid(null); }}
            aria-invalid={error !== null || undefined}
            aria-describedby={[`${id}-hint`, error !== null ? `${id}-error` : ''].filter(Boolean).join(' ')}
            data-profile-name
          />
          <p id={`${id}-hint`} className="of-hint">Up to {NAME_MAX} characters. Your first name shows on your account button.</p>
          {error !== null && <p id={`${id}-error`} className="of-error" data-profile-name-error>{error}</p>}
        </div>
        <button type="submit" className="ui-btn ui-btn--primary" disabled={busy} data-profile-save-name>{busy ? 'Saving…' : 'Save name'}</button>
        <p className="of-status mt-3" role="status" data-profile-name-status>{said}</p>
      </form>
    </section>
  );
}

function EmailCard({ account }: { readonly account: Account }): React.JSX.Element {
  const id = useId();
  return (
    <section className="of-card" aria-labelledby={`${id}-title`} data-profile-email-card>
      <h2 id={`${id}-title`} className="of-legend">Email address</h2>
      <p className="pf-email" data-profile-email>{account.email}</p>
      <p className="of-hint">
        Your email address cannot be changed here. It is how you sign in, and how your team invites you.
      </p>
    </section>
  );
}
