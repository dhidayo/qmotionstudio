import { isViewOnly, useTeam, useTeamLink } from '@/cloud/teamLinks';
import { useEditor } from '@/state/store';
import { useProjectActions } from '@/ui/projects/useProjectActions';

/**
 * Over the picture, on a team design this person cannot change (D-202): a
 * viewer's, one whose team licence has ended, or one no longer shared with
 * them. They can play, scrub, comment and export; the editing controls are
 * dimmed and inert (D-203, `useViewOnly`), and were anything to change,
 * nothing would reach the team design: the sync does not send it, and the
 * server would refuse it. "Make a copy" makes it theirs.
 */
export function TeamDesignBanner({ phone = false }: { phone?: boolean }): React.JSX.Element | null {
  const projectId = useEditor((s) => s.project.id);
  const name = useEditor((s) => s.project.name);
  const link = useTeamLink(projectId);
  const { account } = useTeam();
  const { saveAs } = useProjectActions();
  if (link === null || link.ownerId === account || !isViewOnly(link)) return null;
  const words = link.lost === true
    ? 'This design is no longer shared with you. Changes stay on this device. Make a copy to keep working on it.'
    : !link.active
      ? 'Your team’s licence has ended, so this team design is read-only. Make a copy to change it.'
      : 'View only. You can comment; make a copy to change it.';
  return (
    <div
      role="status"
      data-team-banner={link.lost === true ? 'lost' : !link.active ? 'ended' : 'view-only'}
      className={`flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1.5 border-b border-edge px-3 text-center ${phone ? 'py-1.5 text-[12.5px]' : 'py-2 text-[13px]'}`}
      style={{ background: 'var(--c-pro-soft)', color: 'var(--c-ink)' }}
    >
      <span className="font-medium">{words}</span>
      <button
        type="button"
        onClick={() => { void saveAs(`${name} copy`); }}
        className={`ui-btn ui-btn--secondary ui-btn--sm ${phone ? 'min-h-11' : 'pointer-coarse:min-h-11'}`}
        data-team-make-copy
      >
        Make a copy
      </button>
    </div>
  );
}
