import { lazy, Suspense } from 'react';
import { useSubtitles } from './status';

/**
 * The subtitles window (D-239), fetched the first time it opens. Draws
 * nothing while closed.
 */

const SubtitlesDialog = lazy(() => import('./SubtitlesDialog'));

export function SubtitlesHost(): React.JSX.Element | null {
  const open = useSubtitles((s) => s.open);
  const setOpen = useSubtitles((s) => s.setOpen);
  if (open === null) return null;
  return (
    <Suspense fallback={null}>
      <SubtitlesDialog startSource={open} onClose={() => { setOpen(null); }} />
    </Suspense>
  );
}
