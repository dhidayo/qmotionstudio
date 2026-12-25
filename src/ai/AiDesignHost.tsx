import { lazy, Suspense, useCallback, useEffect } from 'react';
import { SCHEMA_VERSION, type Project } from '@/document/types';
import { projectPhotos } from '@/document/select/media';
import { writeLastOpened, writeProject } from '@/persist/db';
import { useEditor } from '@/state/store';
import { useProjectActions } from '@/ui/projects/useProjectActions';
import { openChangeByAsking, useAi } from './status';

/**
 * "Describe your design" (D-230) and "Change it by asking" (D-238) in the
 * studio. Asks once whether AI is on; while it is off this draws nothing and
 * the menu has no entry. Each window, with the template catalogue it
 * carries, is fetched the first time it opens.
 */

const DescribeDesign = lazy(() => import('./DescribeDesign'));
const ChangeByAsking = lazy(() => import('./ChangeByAsking'));

export function AiDesignHost(): React.JSX.Element | null {
  const describing = useAi((s) => s.describing);
  const setDescribing = useAi((s) => s.setDescribing);
  const changing = useAi((s) => s.changing);
  const setChanging = useAi((s) => s.setChanging);
  const refresh = useAi((s) => s.refresh);
  const openProject = useEditor((s) => s.openProject);
  const showToast = useEditor((s) => s.showToast);
  const { flush } = useProjectActions();

  useEffect(() => { void refresh(); }, [refresh]);

  // As a new design starts (useProjectActions.startNew): the open one written first, then this one, then opened.
  const open = useCallback(async (project: Project): Promise<void> => {
    try {
      await flush();
      await writeProject({ schemaVersion: SCHEMA_VERSION, project });
      await writeLastOpened(project.id);
      openProject(project);
      // Offered at once (D-238): the next thing a person often wants is a small change to what the AI made.
      showToast(`“${project.name}” is open. Change anything you like.`, { action: { label: 'Change it by asking', run: openChangeByAsking } });
    } catch (error: unknown) {
      console.error('Could not open the design.', error);
      showToast('Could not save the design on this device. Try again.', { urgent: true });
    }
  }, [flush, openProject, showToast]);

  if (changing) {
    return (
      <Suspense fallback={null}>
        <ChangeByAsking onClose={() => { setChanging(false); }} />
      </Suspense>
    );
  }
  if (!describing) return null;
  const current = useEditor.getState().project;
  return (
    <Suspense fallback={null}>
      <DescribeDesign
        onClose={() => { setDescribing(false); }}
        onOpen={open}
        photoIds={projectPhotos(current)}
        startAspect={current.aspect}
      />
    </Suspense>
  );
}
