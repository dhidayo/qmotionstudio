import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAccount } from '@/account/account';
import { NOINDEX } from './noindex';
import { adminGet } from './api';
import { NewPasskeyRequired, PasskeyRequired } from './PasskeyGate';
import { AuditSection } from './sections/AuditSection';
import { CalculatorSection } from './sections/CalculatorSection';
import { OrdersSection } from './sections/OrdersSection';
import { OverviewSection } from './sections/OverviewSection';
import { PricingSection } from './sections/PricingSection';
import { SecuritySection } from './sections/SecuritySection';
import { TrialsSection } from './sections/TrialsSection';
import { UserDetail } from './sections/UserDetail';
import { UsersSection } from './sections/UsersSection';
import './admin.css';
import { BRAND } from '@/brand';
import { SiteAccountMenu } from '@/account/AccountMenu';
import { brandLink } from '@/landing/brandLink';
import { NotFoundPage } from '@/landing/NotFoundPage';

/**
 * The platform admin's console, `/admin` (D-189).
 *
 * A chunk of its own, fetched only at this address (src/landing/boot.tsx),
 * never by an ordinary visit. Search engines are told not to list it (a
 * header, deploy/headers.ts, and the meta tag set here).
 *
 * Only an admin sees anything. Signed out, signed in as anyone else, or
 * signed in as an admin the server no longer agrees is one, the page says
 * "Not found", exactly as an address that does not exist would. This check
 * is only for what is shown: every call the console makes is checked again
 * by the server (`requireAdmin`, server/adminApi.ts), which is what protects
 * anything.
 *
 * Sections are addressed by the hash (`#users/abc`), so the browser's Back
 * works and a link can be shared between admins.
 */

type Access = 'checking' | 'admin' | 'not-found' | 'needs-passkey' | 'needs-new-passkey';

/** What `/api/admin/whoami` says about the admin and how they got in (D-189). */
export type Whoami = {
  readonly id: string;
  readonly email: string;
  readonly fresh: boolean;
  readonly signInMethod: 'passkey' | 'email-code' | 'google' | 'recovery' | 'other';
  readonly passkeys: number;
  readonly passkeysWanted: number;
  readonly recoveryCodesLeft: number;
};

export const SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'users', label: 'Users' },
  { id: 'trials', label: 'Trials' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'calculator', label: 'Custom plan calculator' },
  { id: 'audit', label: 'Audit log' },
  { id: 'orders', label: 'Orders' },
  { id: 'security', label: 'Passkeys and recovery codes' },
] as const;

export type SectionId = (typeof SECTIONS)[number]['id'];

export type Place = { readonly section: SectionId; readonly userId: string | null; readonly orderId: string | null };

export function readPlace(hash: string): Place {
  // "#audit?target=abc": the part after "?" is the section's own (a filter).
  const [path = ''] = hash.replace(/^#\/?/, '').split('?');
  const [first = '', second = ''] = path.split('/');
  const section = SECTIONS.find((s) => s.id === first)?.id ?? 'overview';
  const id = second === '' ? null : decodeURIComponent(second);
  return { section, userId: section === 'users' ? id : null, orderId: section === 'orders' ? id : null };
}

function subscribeHash(listener: () => void): () => void {
  window.addEventListener('hashchange', listener);
  return () => { window.removeEventListener('hashchange', listener); };
}

const readHash = (): string => location.hash;

/** Tells search engines not to list the page, while it is open. */
function useNoIndex(): void {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = NOINDEX;
    document.head.appendChild(meta);
    return () => { meta.remove(); };
  }, []);
}

export function AdminConsole(): React.JSX.Element {
  useNoIndex();
  const account = useAccount();
  const [access, setAccess] = useState<Access>('checking');
  const [who, setWho] = useState<Whoami | null>(null);
  const [asked, setAsked] = useState(0);
  const recheck = useCallback(() => { setAsked((n) => n + 1); }, []);

  useEffect(() => {
    if (account.status === 'checking') return undefined;
    if (account.status === 'signed-out' || account.account.role !== 'admin') {
      setAccess('not-found');
      return undefined;
    }
    let alive = true;
    // The server has the last word: the stored role and the list must agree (D-187), and
    // the session must have been signed in with a passkey (D-189).
    void adminGet<Whoami>('/whoami').then((result) => {
      if (!alive) return;
      if (result.ok) {
        setWho(result.data);
        setAccess(result.data.signInMethod === 'recovery' ? 'needs-new-passkey' : 'admin');
      } else {
        setWho(null);
        setAccess(result.code === 'PASSKEY_REQUIRED' ? 'needs-passkey' : 'not-found');
      }
    });
    return () => { alive = false; };
  }, [account, asked]);

  useEffect(() => {
    document.title = access === 'not-found' ? `Page not found · ${BRAND.name}` : access === 'checking' ? BRAND.name : `Admin · ${BRAND.name}`;
  }, [access]);

  if (access === 'checking') return <div className="adm" aria-busy="true" data-admin-checking />;
  if (access === 'not-found') return <NotFound />;
  if (access === 'needs-passkey') return <PasskeyRequired email={account.account?.email ?? ''} onDone={recheck} />;
  if (access === 'needs-new-passkey' && who !== null) return <NewPasskeyRequired who={who} onDone={recheck} />;
  return who === null ? <NotFound /> : <Console who={who} onChanged={recheck} />;
}

/**
 * What anyone but an admin sees: the same as an address that does not exist,
 * the site's own "Page not found" with its bar and footer (D-231). This page
 * already tells search engines not to list it.
 */
export function NotFound(): React.JSX.Element {
  return <NotFoundPage noIndex={false} />;
}

function Console({ who, onChanged }: { readonly who: Whoami; readonly onChanged: () => void }): React.JSX.Element {
  const hash = useSyncExternalStore(subscribeHash, readHash, readHash);
  const place = readPlace(hash);
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);

  // A new section: focus its heading, so a keyboard and a screen reader start there.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const title = main.current?.querySelector<HTMLElement>('[data-admin-title]');
    (title ?? main.current)?.focus({ preventScroll: false });
    window.scrollTo({ top: 0 });
  }, [place.section, place.userId, place.orderId]);

  return (
    <div className="adm" data-admin-console>
      <a href="#admin-main" className="adm-skip">Skip to content</a>
      <header className="adm-bar">
        <p className="adm-brand">
          {/* Only an admin, signed in, sees the console: the logo is Home (D-231). */}
          <a href={brandLink(true).href} aria-label={brandLink(true).label} data-site-brand>{BRAND.name}</a> <span>Admin</span>
        </p>
        <p className="adm-who" data-admin-email>{who.email}</p>
        <SiteAccountMenu current="admin" />
      </header>
      <div className="adm-body">
        <nav className="adm-nav" aria-label="Admin sections">
          <ul>
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} aria-current={place.section === s.id ? 'page' : undefined} data-admin-nav={s.id}>{s.label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <main id="admin-main" ref={main} className="adm-main" tabIndex={-1} data-admin-section={place.section}>
          <SecurityWarning who={who} section={place.section} />
          <Section place={place} onChanged={onChanged} />
        </main>
      </div>
    </div>
  );
}

function Section({ place, onChanged }: { readonly place: Place; readonly onChanged: () => void }): React.JSX.Element {
  switch (place.section) {
    case 'overview': return <OverviewSection />;
    case 'users': return place.userId === null ? <UsersSection /> : <UserDetail key={place.userId} userId={place.userId} />;
    case 'trials': return <TrialsSection />;
    case 'pricing': return <PricingSection />;
    case 'calculator': return <CalculatorSection />;
    case 'audit': return <AuditSection />;
    case 'orders': return <OrdersSection orderId={place.orderId} />;
    case 'security': return <SecuritySection onChanged={onChanged} />;
  }
}

/**
 * While an admin has fewer than two passkeys, or no recovery codes left, a
 * note above every section says so (D-189): losing the one device would
 * otherwise lock them out.
 */
function SecurityWarning({ who, section }: { readonly who: Whoami; readonly section: SectionId }): React.JSX.Element | null {
  const fewPasskeys = who.passkeys < who.passkeysWanted;
  const noCodes = who.recoveryCodesLeft === 0;
  if (!fewPasskeys && !noCodes) return null;
  return (
    <div className="adm-warning" role="note" data-security-warning>
      {fewPasskeys && (
        <p>
          You have {who.passkeys === 1 ? 'only one passkey' : `${String(who.passkeys)} passkeys`}. Add another on a second device, such as your
          phone and your laptop, so losing one does not lock you out of the console.
        </p>
      )}
      {noCodes && <p>You have no recovery codes. Make some, and keep them somewhere safe away from your devices.</p>}
      {section !== 'security' && <p><a href="#security">Passkeys and recovery codes</a></p>}
    </div>
  );
}
