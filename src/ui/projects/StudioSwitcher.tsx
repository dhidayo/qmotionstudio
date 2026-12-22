import { useMemo } from 'react';
import { useAccount } from '@/account/account';
import { openInbox } from '@/messages/inboxWindowState';
import { useEditor } from '@/state/store';
import { switcherActions } from '@/switcher/actions';
import { SwitcherHost } from '@/switcher/SwitcherHost';
import { goHome, saveForHome } from '@/ui/shell/goHome';
import { saveAndLeave } from '@/ui/shell/reload';
import { useOpenDesign } from './useOpenDesign';
import { useProjectActions } from './useProjectActions';
import { useProjectFile } from './useProjectFile';

/**
 * The quick switcher in the studio (D-222): Ctrl+K (⌘K on a Mac), or Find a
 * design in the menu. A design opens here, in place, once the open one is
 * saved; Home, All designs and the Inbox's page are left for the same way
 * the logo leaves (D-215), saving first. Manage designs opens what is left of
 * the old list of designs: renaming, copying, sharing and deleting.
 */
export function StudioSwitcher(): React.JSX.Element {
  const account = useAccount().account;
  const currentId = useEditor((s) => s.project.id);
  const currentName = useEditor((s) => s.project.name);
  const setProjectsOpen = useEditor((s) => s.setProjectsOpen);
  const { startNew } = useProjectActions();
  const file = useProjectFile();
  const { openStored, openFromAccount, openShared } = useOpenDesign();
  const openFile = file.open;

  const actions = useMemo(() => switcherActions({
    newImage: () => { void startNew('template'); },
    newVideo: () => { void startNew('blank'); },
    openFile,
    manage: () => { setProjectsOpen(true); },
    allDesigns: () => { void saveForHome().finally(() => { location.assign('/designs'); }); },
    home: goHome,
    // The Inbox is a team's (D-206), in its window over the studio (D-218).
    inbox: account?.plan === 'team' ? () => { if (!openInbox()) saveAndLeave(useEditor.getState().project, '/inbox'); } : undefined,
  }), [startNew, openFile, setProjectsOpen, account?.plan]);

  return (
    <>
      <SwitcherHost
        currentId={currentId}
        currentName={currentName}
        actions={actions}
        openDesign={(design, facts) => {
          const remote = facts.cloud?.find((entry) => entry.id === design.id);
          if (design.summary === null) return remote === undefined ? Promise.resolve('That design is not in your account any more.') : openFromAccount(remote);
          return openStored(design.id, remote);
        }}
        openShared={(design) => openShared(design, account?.id ?? null)}
      />
      {file.input}
    </>
  );
}
