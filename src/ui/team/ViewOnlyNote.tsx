import { VIEW_ONLY_NOTE } from './viewOnly';

/** One plain line over editing controls that a view-only team design has turned off (D-203). */
export function ViewOnlyNote({ className = '' }: { className?: string }): React.JSX.Element {
  return (
    <p data-view-only-note className={`text-[12px] font-medium text-ink-muted ${className}`}>
      {VIEW_ONLY_NOTE}
    </p>
  );
}
