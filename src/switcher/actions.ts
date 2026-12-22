import { MODE_COPY } from '@/ui/shell/modeLabels';
import type { SwitcherAction } from './QuickSwitcher';

/**
 * The switcher's things to do (D-222), worded once for the studio and the
 * site, so the same action reads the same wherever it is found. Each page
 * passes what each one does there; one it leaves out is not offered (Home
 * on Home, the Inbox off a team, Manage designs off the studio).
 */

export type ActionRuns = {
  readonly newImage: () => void;
  readonly newVideo: () => void;
  readonly openFile: () => void;
  /** The studio's Manage designs: rename, copy, share or delete one. */
  readonly manage?: (() => void) | undefined;
  readonly allDesigns?: (() => void) | undefined;
  readonly home?: (() => void) | undefined;
  readonly inbox?: (() => void) | undefined;
};

export function switcherActions(runs: ActionRuns): SwitcherAction[] {
  const actions: SwitcherAction[] = [
    { key: 'new-image', name: MODE_COPY.showcase.newProject, hint: MODE_COPY.showcase.newHint, keywords: ['create', 'start', 'picture', 'post'], at: 0, icon: 'image', run: runs.newImage },
    { key: 'new-video', name: MODE_COPY.motionAd.newProject, hint: MODE_COPY.motionAd.newHint, keywords: ['create', 'start', 'movie', 'clip'], at: 0, icon: 'video', run: runs.newVideo },
    { key: 'open-file', name: 'Open design file…', hint: 'A design saved as a file, from this device', keywords: ['import', 'upload', 'file'], at: 0, icon: 'file', run: runs.openFile },
  ];
  if (runs.manage) actions.push({ key: 'manage', name: 'Manage designs', hint: 'Rename, copy, share or delete a design', keywords: ['delete', 'rename', 'copy', 'share', 'remove'], at: 0, icon: 'manage', run: runs.manage });
  if (runs.allDesigns) actions.push({ key: 'all-designs', name: 'All designs', hint: 'Every design, on a page of its own', keywords: ['library', 'browse', 'list'], at: 0, icon: 'grid', run: runs.allDesigns });
  if (runs.home) actions.push({ key: 'home', name: 'Go to Home', hint: 'Recent work and what needs you', keywords: ['dashboard', 'start page'], at: 0, icon: 'home', run: runs.home });
  if (runs.inbox) actions.push({ key: 'inbox', name: 'Inbox', hint: 'Messages, mentions and comments', keywords: ['messages', 'mentions', 'comments'], at: 0, icon: 'inbox', run: runs.inbox });
  return actions;
}
