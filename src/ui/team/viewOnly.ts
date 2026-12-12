import { isViewOnly, teamLinkOf, useTeamLink } from '@/cloud/teamLinks';
import { useEditor } from '@/state/store';

/**
 * Whether the open project is a team design this person cannot change
 * (D-202, D-203): a viewer's, one whose team's licence has ended, or one no
 * longer shared with them. The one answer every editing control asks, so the
 * inspector, the row of actions, the library, the picture, the keys and the
 * phone's tools all agree. Play, the time, Comments, Export, Projects and
 * Make a copy never ask. A person's own designs, and an editor's, admin's or
 * owner's team designs, are never view-only.
 */
export function useViewOnly(): boolean {
  const projectId = useEditor((s) => s.project.id);
  return isViewOnly(useTeamLink(projectId));
}

/** The same answer, read when it is needed: for a key press or a paste. */
export function viewOnlyNow(): boolean {
  return isViewOnly(teamLinkOf(useEditor.getState().project.id));
}

/** Said where the editing controls would be, and when a design is picked. */
export const VIEW_ONLY_NOTE = 'View only. Make a copy to change this design.';

/** `inert` on an element while `on`: nothing inside can be pressed, focused or typed into. */
export function inertWhen(on: boolean): { inert?: '' } {
  return on ? { inert: '' } : {};
}

/** A view-only area's look: dimmed, so it reads as unavailable. */
export const VIEW_ONLY_DIM = 'opacity-40 select-none';
