import { useCallback } from 'react';
import { migrate } from '@/document/migrate';
import { referencedMedia } from '@/document/select/media';
import { readProject, writeLastOpened } from '@/persist/db';
import { restoreMedia } from '@/persist/media';
import type { CloudProjectSummary } from '@/cloud/rules';
import { accountIsNewer, flushCloud, pullProject, pullTeamDesign } from '@/cloud/sync';
import type { TeamDesignSummary } from '@/cloud/teamDesigns';
import { linkFor } from '@/cloud/teamLinks';
import { teamDesignHref } from '@/home/designs';
import { useEditor } from '@/state/store';
import { useMediaStore } from '@/ui/media/MediaProvider';
import { saveForHome } from '@/ui/shell/goHome';
import { useProjectActions } from './useProjectActions';

/**
 * Opening another design in the studio, in place (§13, D-195, D-202), for
 * the quick switcher (D-222). Each writes the open design first, as every
 * change of design does (useProjectActions), and its media before it is
 * shown, so it never appears half-drawn. Each resolves with words to say
 * when it could not, or null once it is open.
 */
export function useOpenDesign(): {
  openStored: (id: string, remote: CloudProjectSummary | undefined) => Promise<string | null>;
  openFromAccount: (summary: CloudProjectSummary) => Promise<string | null>;
  openShared: (design: TeamDesignSummary, account: string | null) => Promise<string | null>;
} {
  const media = useMediaStore();
  const { flush } = useProjectActions();

  /** A design only in the account comes down to this device first (D-195). */
  const openFromAccount = useCallback(async (summary: CloudProjectSummary): Promise<string | null> => {
    try {
      await flush();
      await flushCloud();
      const pulled = await pullProject(summary.id);
      if (typeof pulled === 'string') return pulled;
      await restoreMedia(media, referencedMedia(pulled.project));
      await writeLastOpened(pulled.project.id);
      const { openProject, showToast } = useEditor.getState();
      openProject(pulled.project);
      showToast(pulled.missing > 0
        ? `Opened “${pulled.project.name}”. ${String(pulled.missing)} file${pulled.missing === 1 ? '' : 's'} could not be downloaded.`
        : `Opened “${pulled.project.name}” from your account.`);
      return null;
    } catch (caught) {
      console.error('Could not open that design from the account.', caught);
      return 'Could not open that design from your account.';
    }
  }, [flush, media]);

  /** A design on this device; the account's copy instead when it changed elsewhere since this device had it. */
  const openStored = useCallback(async (id: string, remote: CloudProjectSummary | undefined): Promise<string | null> => {
    if (id === useEditor.getState().project.id) return null;
    try {
      // Leaving a document is the moment to write it (useProjectActions).
      await flush();
      if (remote !== undefined && await accountIsNewer(remote.id, remote.currentVersion)) return await openFromAccount(remote);
      const stored = await readProject(id);
      if (stored === null) return remote !== undefined ? await openFromAccount(remote) : 'That design is no longer on this device.';
      const result = migrate({ ...stored.project, schemaVersion: stored.schemaVersion });
      if (!result.ok) return result.reason;
      await restoreMedia(media, referencedMedia(result.project));
      await writeLastOpened(result.project.id);
      const { openProject, showToast } = useEditor.getState();
      openProject(result.project);
      showToast(`Opened “${result.project.name}”.`);
      return null;
    } catch (caught) {
      console.error('Could not open that design.', caught);
      return 'Could not open that design.';
    }
  }, [flush, media, openFromAccount]);

  /** A team design, from its sharer's space, always as it is there now (D-202). */
  const openShared = useCallback(async (design: TeamDesignSummary, account: string | null): Promise<string | null> => {
    const link = linkFor(design);
    if (link === null) {
      // The team is not known here yet: the studio opens it by its address once saved, as a link from Home does.
      await saveForHome();
      location.assign(teamDesignHref(design.ownerId, design.projectId));
      return new Promise<string | null>(() => undefined);
    }
    try {
      await flush();
      await flushCloud();
      const pulled = await pullTeamDesign(design.ownerId, design.projectId, link);
      if (typeof pulled === 'string') return pulled;
      await restoreMedia(media, referencedMedia(pulled.project));
      await writeLastOpened(pulled.project.id);
      const { openProject, showToast } = useEditor.getState();
      openProject(pulled.project);
      showToast(`Opened “${pulled.project.name}”, shared by ${design.ownerId === account ? 'you' : design.ownerName}.`);
      return null;
    } catch (caught) {
      console.error('Could not open that team design.', caught);
      return 'Could not open that team design.';
    }
  }, [flush, media]);

  return { openStored, openFromAccount, openShared };
}
