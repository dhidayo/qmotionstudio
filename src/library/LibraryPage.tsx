import { useEffect } from 'react';
import { BRAND } from '@/brand';
import { AppShell } from '@/shell/AppShell';
import '@/home/home.css';
import './library.css';
import { LibraryView } from './LibraryView';

/**
 * The library page, `/designs` (D-219), drawn by the site's code without the
 * editor, inside the frame of signed-in pages (src/shell/AppShell.tsx): its
 * top bar with Search designs, the sidebar or the phone's tab bar, and the
 * footer, around the library's body (./LibraryView.tsx).
 */
export function LibraryPage(): React.JSX.Element {
  useEffect(() => { document.title = `Designs · ${BRAND.name}`; }, []);
  return (
    <AppShell page="designs">
      <div className="hm lib-main" data-library-page>
        <LibraryView />
      </div>
    </AppShell>
  );
}
