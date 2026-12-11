import { useAccount } from '@/account/account';
import { Header, type SitePage } from '../Landing';

/** The site's bar on the pages that read the account (D-202): signed in, it says who, not Sign in. */
export function SiteHeader({ page }: { page: SitePage }): React.JSX.Element {
  const state = useAccount();
  return <Header page={page} signedIn={state.status === 'signed-in' ? { name: state.account.name, email: state.account.email } : null} />;
}
