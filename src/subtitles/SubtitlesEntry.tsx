import { useEffect } from 'react';
import { useEditor } from '@/state/store';
import { askSubtitlesStatus, openSubtitles, useSubtitles } from './status';

/**
 * "Add subtitles…" under a video's sound (D-239). Shown while subtitles are
 * switched on, or when the design already has some to change; otherwise
 * nothing at all.
 */
export function SubtitlesEntry({ sourceId }: { sourceId: string }): React.JSX.Element | null {
  const enabled = useSubtitles((s) => s.status.enabled);
  const has = useEditor((s) => s.project.mode === 'motionAd' && (s.project.subtitles?.lines.length ?? 0) > 0);
  useEffect(() => { void askSubtitlesStatus(); }, []);
  if (!enabled && !has) return null;
  return (
    <div className="mt-3 border-t border-edge pt-3" data-subtitles-entry>
      <button
        type="button"
        onClick={() => { openSubtitles(sourceId); }}
        className="ui-btn ui-btn--secondary w-full pointer-coarse:min-h-11"
      >
        {has ? 'Subtitles…' : 'Add subtitles…'}
      </button>
      <p className="m-0 mt-1 text-[10px] text-ink-faint">
        {has ? 'Change the words, the times and how they look.' : 'Writes out what is said, timed to the video.'}
      </p>
    </div>
  );
}
