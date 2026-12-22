import { lazy, Suspense } from 'react';
import type { SwitcherProps } from './QuickSwitcher';
import { closeSwitcher, useSwitcherHost } from './switcherState';

// Its own chunk: the window and its search load the first time someone opens it.
const QuickSwitcher = lazy(() => import('./QuickSwitcher'));

/**
 * Where the quick switcher is drawn (D-222). Mounting it makes Ctrl+K (⌘K on
 * a Mac) and `openSwitcher` work on the page; the page says what opening a
 * design and each action mean.
 */
export function SwitcherHost(props: Omit<SwitcherProps, 'onClose'>): React.JSX.Element | null {
  const open = useSwitcherHost();
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <QuickSwitcher {...props} onClose={closeSwitcher} />
    </Suspense>
  );
}
