import { useState } from 'react';
import { canEditTeamDesign } from '@/cloud/teamDesigns';
import { useCloudAccount } from '@/cloud/sync';
import { useTeam, useTeamLink } from '@/cloud/teamLinks';
import { useEditor } from '@/state/store';
import { Icon } from '@/ui/mobile/Icon';
import { useOverlays } from '@/ui/shell/overlays';
import { shareOpenProject, unshareOpenProject } from './TeamDesignsHost';

/**
 * Share, in the studio's top bar (D-205), for anyone on a team who may share.
 *
 * Team comments exist only on a design shared with the team (D-202; any
 * other design's Comments holds private notes, D-210), and sharing was two
 * menus deep, so nobody found commenting. Now the bar says it: Share
 * shares the open design at once; once it is shared, the button says
 * "Shared", and pressing it offers Stop sharing. Comments then appears
 * beside it.
 *
 * Not shown signed out, off a team, to a viewer (who cannot share), on an
 * ended team licence, or on a design someone else shared (its Comments
 * button is there instead).
 */
export function ShareButton({ phone = false, row = false }: {
  phone?: boolean;
  /** A row of the phone's menu, words and all (D-231): where a narrow phone's bar has no room for it. */
  row?: boolean;
}): React.JSX.Element | null {
  const account = useCloudAccount();
  const projectId = useEditor((s) => s.project.id);
  const link = useTeamLink(projectId);
  const { team } = useTeam();
  const openMenu = useOverlays((o) => o.openMenu);
  const [busy, setBusy] = useState(false);

  if (account === null) return null;
  // Someone else's design, reached through the team: theirs to share.
  if (link !== null && link.ownerId !== account) return null;
  const shared = link !== null && link.lost !== true;
  const mayShare = team !== null && team.active && canEditTeamDesign(team.role, false);
  if (!shared && !mayShare) return null;

  const press = (event: React.MouseEvent<HTMLButtonElement>): void => {
    if (busy) return;
    if (!shared) {
      setBusy(true);
      void shareOpenProject().finally(() => { setBusy(false); });
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    openMenu({
      x: Math.max(8, box.right - 260),
      y: box.bottom + 4,
      title: 'Shared with your team',
      items: [
        {
          label: 'Stop sharing',
          hint: 'It stays in your designs; the team’s comments on it go with it',
          danger: true,
          onSelect: () => {
            setBusy(true);
            void unshareOpenProject(account).finally(() => { setBusy(false); });
          },
        },
      ],
    });
  };

  const words = shared ? 'Shared' : busy ? 'Sharing…' : 'Share';
  if (row) {
    return (
      <button
        type="button"
        onClick={press}
        disabled={busy && !shared}
        aria-haspopup={shared ? 'menu' : undefined}
        data-share-row={shared ? 'shared' : 'share'}
        className="ui-menu-item flex min-h-11 w-full items-center justify-between gap-3 px-2 py-2.5 text-left text-[15px] hover:bg-sunk active:bg-sunk"
      >
        <span>{shared ? 'Shared with your team' : busy ? 'Sharing…' : 'Share with your team'}</span>
        <span className="shrink-0 text-[13px] text-ink-faint">{shared ? 'Options' : 'Everyone on it can comment'}</span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={press}
      disabled={busy && !shared}
      aria-haspopup={shared ? 'menu' : undefined}
      // Named by what it shows (WCAG 2.5.3), with what it does after.
      aria-label={shared ? 'Shared with your team. Options' : 'Share with your team'}
      title={shared ? 'Shared with your team: everyone on it can open it and comment' : 'Share this design with your team, so everyone on it can open it and comment'}
      data-share-button={shared ? 'shared' : 'share'}
      className={phone
        ? 'relative grid size-11 shrink-0 place-items-center rounded-full text-ink'
        : 'ui-btn ui-btn--secondary shrink-0 gap-1.5'}
    >
      <Icon name={shared ? 'teamShared' : 'team'} size={phone ? 22 : 16} />
      {/* The word from 1280 pixels up (D-218); the label above names it either way. */}
      <span className={phone ? 'sr-only' : 'max-xl:sr-only'}>{words}</span>
    </button>
  );
}
