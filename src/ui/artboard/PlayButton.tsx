import { Icon } from '@/ui/mobile/Icon';

/**
 * Play, Pause and Replay under the picture and in the timeline (D-182).
 *
 * "The Play button should be a color that is easily seen. So, do color you
 * used for Export button." The accent budget (D-176) is now Export and Play:
 * the same terracotta pill as Export, white words, in every state, so the
 * button never changes colour under the pointer as it toggles. A fixed width
 * keeps the time beside it from jumping between Play, Pause and Replay.
 */
export function PlayButton({
  playing,
  ended = false,
  onToggle,
}: {
  playing: boolean;
  ended?: boolean;
  onToggle: () => void;
}): React.JSX.Element {
  const label = playing ? 'Pause' : ended ? 'Replay' : 'Play';
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      data-play-button
      className="ui-btn ui-btn--cta ui-btn--sm w-[4.75rem] shrink-0 gap-1 px-2 text-[12px]"
    >
      <Icon name={playing ? 'pause' : ended ? 'replay' : 'play'} size={12} />
      {label}
    </button>
  );
}
