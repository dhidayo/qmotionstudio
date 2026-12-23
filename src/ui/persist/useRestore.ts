import { useEffect, useState } from 'react';
import { migrate } from '@/document/migrate';
import { referencedMedia } from '@/document/select/media';
import type { Project } from '@/document/types';
import type { MediaStore } from '@/media/store';
import { readLastOpened, readProject, writeLastOpened } from '@/persist/db';
import { restoreMedia } from '@/persist/media';
import { renderParams } from '@/dev/renderParams';
import { useEditor } from '@/state/store';
import { hasWork } from '@/state/starter';
import { freshDesign, plainOpeners } from '@/state/freshDesign';
import { isUntouchedNew } from '@/document/untouched';
import { getAccountState, subscribeAccount } from '@/account/account';
import { cloudApi, isOffline } from '@/cloud/api';
import { readTeamLinks } from '@/cloud/meta';
import { accountIsNewer, cloudAccount, pullProject } from '@/cloud/sync';
import { isTeamCopy, useTeamRevision } from '@/cloud/teamLinks';
import { MODE_COPY } from '@/ui/shell/modeLabels';
import { daysLeftWords } from '@/cloud/binRules';
import { findInBin, restoreFromBin, syncBin } from '@/library/binActions';
import { isBinnedOnDevice } from '@/persist/bin';
import { offerWelcomeBack } from './welcomeBack';
import { addressFor, findLinkedDesign, studioLinkOf, type StudioLink } from './studioLink';

/**
 * Reopening the last project on load (§13).
 *
 * A deep link wins. `?template=` and `?scene=` mean "show me this", and they
 * are how `npm run thumbs` and the whole visual suite drive the app — so a URL
 * that names something always starts fresh from it, and only a plain visit
 * reopens what was last worked on. That also matches what a link is *for*:
 * sending someone a template and having it open their own half-finished ad
 * instead would be worse than useless.
 *
 * Each design has an address too (D-214, src/ui/persist/studioLink.ts):
 * `?project=<id>` opens that design of the person's own, from this device or
 * their account, and `?new=image` or `?new=video` starts one as the menu's
 * New image and New video do. Afterwards the address names the open design
 * and keeps up with it, so a reload reopens it and never starts another.
 */

/** How long a link waits to learn who is signed in before treating the person as signed out. */
const ACCOUNT_WAIT_MS = 4_000;

/** Who is signed in to the account, once the server has said (or after a short wait); null signed out. */
function decidedAccount(): Promise<string | null> {
  if (getAccountState().status !== 'checking') return Promise.resolve(cloudAccount());
  return new Promise((resolve) => {
    const done = (): void => { clearTimeout(timer); stop(); resolve(cloudAccount()); };
    const timer = setTimeout(done, ACCOUNT_WAIT_MS);
    const stop = subscribeAccount(() => { if (getAccountState().status !== 'checking') done(); });
  });
}

const NOT_FOUND = 'We couldn’t find that design.';

/** The frame of the video a first visit opens on: upright, as most social video is (D-234). */
const FIRST_VIDEO_ASPECT = '9:16';

/** Says which photos could not be reopened (§16: never silently). */
function tellMissing(missing: readonly string[]): void {
  if (missing.length === 0) return;
  console.error(`Could not reopen ${missing.length} saved file(s).`, missing);
  useEditor.getState().showToast(
    missing.length === 1
      ? 'One photo from last time could not be reopened in this browser. Select its frame and choose Replace to add it again.'
      : `${missing.length} photos from last time could not be reopened in this browser. Select their frames and choose Replace to add them again.`,
  );
}

export type RestoreState =
  | { readonly phase: 'starting' }
  | { readonly phase: 'ready'; readonly missing: readonly string[] };

function deepLinked(): boolean {
  const params = renderParams();
  return params.template !== null || params.scene !== null;
}

export function useRestore(media: MediaStore): RestoreState {
  const openProject = useEditor((s) => s.openProject);
  /*
   * A deep link is known before the first render, so it is the initial state
   * rather than something an effect corrects a moment later — which would be
   * a second render for a fact that never changes.
   */
  const [state, setState] = useState<RestoreState>(() =>
    deepLinked() ? { phase: 'ready', missing: [] } : { phase: 'starting' },
  );

  useEffect(() => {
    if (deepLinked()) return;

    /*
     * Read through a function, not as a variable.
     *
     * A plain flag assigned only inside the cleanup closure gets narrowed to a
     * literal, and every check against it after the first then looks like dead
     * code. A call cannot be narrowed, which is the honest description anyway:
     * whether this effect is still wanted is not knowable until it is asked.
     */
    const alive = { current: true };
    const stillWanted = (): boolean => alive.current;

    /** The last design worked on, as a plain visit opens it (§13). */
    const restoreLast = async (): Promise<void> => {
      const id = await readLastOpened();
      // A design moved to the Bin (D-220) is not reopened.
      const stored = id === null || await isBinnedOnDevice(id) ? null : await readProject(id);
      if (!stillWanted()) return;

      if (!stored) {
        // Nothing to reopen: the studio lands in Video, on a design picked at random (D-234).
        // (The browser tests ask for the plain starter instead, which is already open.)
        if (!plainOpeners()) {
          const fresh = await freshDesign('motionAd', FIRST_VIDEO_ASPECT);
          if (!stillWanted()) return;
          openProject(fresh);
        }
        setState({ phase: 'ready', missing: [] });
        return;
      }

      const result = migrate({ ...stored.project, schemaVersion: stored.schemaVersion });
      if (!result.ok) {
        // §16: say so rather than opening something half-understood.
        console.error(`Could not open the last project: ${result.reason}`);
        setState({ phase: 'ready', missing: [] });
        return;
      }

      /*
       * Media first, then the document.
       *
       * The other way round paints one frame of a project whose photographs
       * have not arrived, which reads as the save having lost them.
       */
      const { missing } = await restoreMedia(media, referencedMedia(result.project));
      if (!stillWanted()) return;

      openProject(result.project);
      setState({ phase: 'ready', missing });
      // Coming back to work asks whether to carry on or start anew (D-168).
      offerWelcomeBack(stored.savedAt, hasWork(result.project));
      /*
       * §16: never silently. A photo that could not be reopened leaves an
       * empty frame, and an empty frame with no explanation reads as the app
       * having thrown the picture away.
       */
      tellMissing(missing);
    };

    /** Opens a ready document as any open does: media first, then the document, remembered for next time. */
    const openReady = async (project: Project): Promise<readonly string[]> => {
      const { missing } = await restoreMedia(media, referencedMedia(project));
      await writeLastOpened(project.id);
      return missing;
    };

    /** `?project=<id>`: the person's own design, or a plain start with a word why not. */
    const openLinked = async (id: string): Promise<void> => {
      const found = await findLinkedDesign(id, {
        readProject,
        account: decidedAccount,
        teamOwnerOf: async (account, projectId) => (await readTeamLinks(account)).get(projectId)?.ownerId ?? null,
        accountDesigns: async () => {
          const listed = await cloudApi.projects();
          if (listed.ok) return listed.data.projects;
          return isOffline(listed) ? 'offline' : [];
        },
        accountIsNewer,
        inBin: findInBin,
      });
      if (!stillWanted()) return;
      const { showToast } = useEditor.getState();
      if (found.where === 'bin') {
        // In the Bin (D-220): the studio starts as usual and says so, with Restore, which opens it.
        await restoreLast();
        if (!stillWanted()) return;
        showToast(`“${found.name}” is in the Bin. ${daysLeftWords(found.binnedAt, Date.now())} unless you restore it.`, {
          action: {
            label: 'Restore',
            run: () => {
              void restoreFromBin(id).then((result) => {
                if (result.ok) location.assign(`/studio?project=${encodeURIComponent(id)}`);
                else useEditor.getState().showToast(result.message, { sticky: true, urgent: true });
              });
            },
          },
        });
        return;
      }
      if (found.where === 'device') {
        const result = migrate({ ...found.stored.project, schemaVersion: found.stored.schemaVersion });
        if (!result.ok) {
          console.error(`Could not open the linked design: ${result.reason}`);
          showToast(NOT_FOUND);
          await restoreLast();
          return;
        }
        const missing = await openReady(result.project);
        if (!stillWanted()) return;
        openProject(result.project);
        setState({ phase: 'ready', missing });
        tellMissing(missing);
        return;
      }
      if (found.where === 'account') {
        // Down to this device first, as the Switch project dialog brings one (D-195).
        const pulled = await pullProject(found.summary.id);
        if (!stillWanted()) return;
        if (typeof pulled === 'string') {
          showToast(pulled, { sticky: true });
          await restoreLast();
          return;
        }
        const missing = await openReady(pulled.project);
        if (!stillWanted()) return;
        openProject(pulled.project);
        setState({ phase: 'ready', missing: [] });
        showToast(pulled.missing > 0 || missing.length > 0
          ? `Opened “${pulled.project.name}”. ${String(pulled.missing + missing.length)} file${pulled.missing + missing.length === 1 ? '' : 's'} could not be downloaded.`
          : `Opened “${pulled.project.name}” from your account.`);
        return;
      }
      showToast(found.where === 'offline' ? 'You’re offline. Designs in your account open once you’re back online.' : NOT_FOUND);
      await restoreLast();
    };

    /** `?new=image` or `?new=video`: exactly as the menu's New image and New video (useProjectActions). */
    const startNew = async (mode: 'showcase' | 'motionAd'): Promise<void> => {
      // In the frame last worked in, as the menu starts one in the frame in use.
      const lastId = await readLastOpened();
      const last = lastId === null ? null : await readProject(lastId);
      const aspect = last?.project.aspect ?? useEditor.getState().project.aspect;
      // On a design picked at random, and not saved until it is changed (D-234).
      const project = await freshDesign(mode, aspect);
      if (!stillWanted()) return;
      openProject(project);
      setState({ phase: 'ready', missing: [] });
      useEditor.getState().showToast(MODE_COPY[mode].started);
    };

    const link: StudioLink = studioLinkOf(location.search);

    void (async () => {
      try {
        if (link?.kind === 'project') await openLinked(link.id);
        else if (link?.kind === 'new') await startNew(link.mode);
        else await restoreLast();
      } catch (error) {
        if (!stillWanted()) return;
        console.error('Could not read saved work.', error);
        setState({ phase: 'ready', missing: [] });
      }
    })();

    return () => { alive.current = false; };
  }, [media, openProject]);

  /*
   * The address keeps up with the open design (D-214): `?project=<id>` for
   * the person's own, nothing for a team design someone else shared, and
   * never `new=`. Replaced, not pushed: Back leaves the studio as before.
   * Again when the team's links change, as they say which designs are
   * someone else's.
   */
  const teamRevision = useTeamRevision();
  const ready = state.phase === 'ready';
  useEffect(() => {
    if (!ready || deepLinked()) return;
    /*
     * A new design nobody has touched is not saved (D-234), so the address
     * does not name it until the first change makes it a kept design.
     */
    let named: string | null = null;
    const keep = (project: Project): void => {
      const id = isUntouchedNew(project) || isTeamCopy(project.id) ? null : project.id;
      named = id;
      const next = addressFor(location, id);
      if (next !== null) history.replaceState(history.state, '', next);
    };
    keep(useEditor.getState().project);
    return useEditor.subscribe((now, before) => {
      if (now.project === before.project) return;
      if (now.project.id !== before.project.id || (named === null && !isTeamCopy(now.project.id) && !isUntouchedNew(now.project))) keep(now.project);
    });
  }, [ready, teamRevision]);

  /*
   * The Bin keeps up with the account and its 30 days (D-220): once the
   * studio is ready, and again whenever someone signs in or out.
   */
  useEffect(() => {
    if (!ready) return undefined;
    const run = (): void => { void syncBin().catch((error: unknown) => { console.warn('Could not bring the Bin up to date.', error); }); };
    run();
    let was = cloudAccount();
    return subscribeAccount(() => {
      const now = cloudAccount();
      if (now === was) return;
      was = now;
      run();
    });
  }, [ready]);

  return state;
}
