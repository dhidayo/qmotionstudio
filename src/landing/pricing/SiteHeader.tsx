import { Header, type SitePage } from '../Landing';

/** The site's bar on its other pages (D-202, D-204): the same bar as the home page's, account and all. */
export function SiteHeader({ page }: { page: SitePage }): React.JSX.Element {
  return <Header page={page} />;
}
