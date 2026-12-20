import { ASPECTS, type Aspect } from '@/core/types';
import { useEditor } from '@/state/store';
import { AccountButton } from './AccountMenu';
import { CloudBadge } from '@/ui/cloud/CloudStatus';
import { openVersionHistory } from '@/ui/cloud/VersionHistory';
import { cloudAccount, useCloudAccount, useCloudStatus } from '@/cloud/sync';
import type { SaveState } from '@/ui/persist/saveState';
import { ProjectTitle } from '@/ui/projects/ProjectTitle';
import { MODE_COPY } from './modeLabels';
import { switchMode } from './switchMode';
import { useOverlays } from './overlays';
import { chord, readInputCaps, useInputCaps } from './platform';
import { useLayout } from './useLayout';
import { useProjectActions } from '@/ui/projects/useProjectActions';
import { useProjectFile } from '@/ui/projects/useProjectFile';
import { showQuickStart } from '@/ui/onboarding/quickStartState';
import { BRAND } from '@/brand';
import { homeLinkProps } from './goHome';
import { CommentsButton } from '@/ui/comments/CommentsPanel';
import { ShareButton } from '@/ui/team/ShareButton';
import { canEditTeamDesign } from '@/cloud/teamDesigns';
import { currentTeam, teamLinkOf } from '@/cloud/teamLinks';
import { shareOpenProject, unshareOpenProject } from '@/ui/team/TeamDesignsHost';
import { inertWhen, useViewOnly, VIEW_ONLY_DIM } from '@/ui/team/viewOnly';
import { Icon } from '@/ui/mobile/Icon';

export function TopBar(): React.JSX.Element {
  const project = useEditor((s) => s.project);
  const setAspect = useEditor((s) => s.setAspect);
  const save = useEditor((s) => s.saveState);
  const cloudState = useCloudStatus();
  const cloudSaysSaved = useCloudAccount() !== null && (cloudState === 'saved' || cloudState === 'saving');
  const compact = useLayout() !== 'desktop';
  const caps = useInputCaps();
  const viewOnly = useViewOnly();

  return (
    <header
      // Frosted over the colour field (D-174): it floats over the page, it is not a navy block.
      className="glass-bar flex shrink-0 items-center gap-2 overflow-x-auto border-b lg:gap-4"
      // Below the status bar of an installed app on a tablet (D-179); nothing changes elsewhere.
      style={{
        height: 'calc(var(--h-topbar) + env(safe-area-inset-top, 0px))',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        paddingLeft: 'max(12px, env(safe-area-inset-left, 0px))',
        paddingRight: 'max(12px, env(safe-area-inset-right, 0px))',
      }}
    >
      <AppMenu />
      {/*
        * The mark (brand/s-mark.svg), cut by `npm run brand`: the way back to
        * Home at /home (D-213, D-215), signed in or not. The design is saved
        * first, to this device and the account, as switching designs does.
        */}
      <a
        {...homeLinkProps()}
        // Says "Home", and starts with the word shown beside the mark on a wide screen (WCAG 2.5.3).
        aria-label={`${BRAND.name}, Home`}
        title="Home"
        data-studio-brand
        className="flex min-h-9 shrink-0 items-center gap-2 rounded-md pr-1 text-ink no-underline"
      >
        <img src="/brand-mark.png" alt="" aria-hidden width={24} height={24} className="size-6 rounded-md" />
        <span className="font-headline hidden text-[14px] font-bold lg:inline">
          {BRAND.name}
        </span>
      </a>

      {/*
        * Where you are (D-217): Home, then Image and Video. The owner: "Home
        * can take us back to the dashboard if user is going back to see other
        * works." Home is a link, saved first like the logo; Image and Video
        * stay the mode, and only they dim on a design this person cannot
        * change (D-203), so Home is always in reach.
        */}
      <div className="ui-seg shrink-0 items-stretch" data-place-switch>
        <a
          {...homeLinkProps()}
          title="Home: all your designs"
          data-studio-home
          // The word from a wide screen up; under that the house alone, so a tablet keeps room for the design's name.
          className="ui-seg-opt flex items-center gap-1 whitespace-nowrap px-2 py-1 text-[12px] no-underline lg:px-2.5"
        >
          <Icon name="home" size={14} />
          <span className="sr-only lg:not-sr-only">Home</span>
        </a>
        <span aria-hidden className="my-1 w-px shrink-0 bg-[var(--c-edge)]" />
        <ModeSwitch viewOnly={viewOnly} />
      </div>

      {/*
        * What changes the design as a whole: the frame shape and the history.
        * Dimmed and inert on a team design this person cannot change (D-203);
        * the project, Comments, Export and the account stay in reach.
        */}
      <div
        className={`flex shrink-0 items-center gap-2 lg:gap-4 ${viewOnly ? VIEW_ONLY_DIM : ''}`}
        {...inertWhen(viewOnly)}
        data-edit-actions
      >
        {/* One chip that opens the five shapes when the bar is short of room (D-116). */}
        {compact ? (
          <button
            type="button"
            onClick={() => { useOverlays.getState().openPhonePanel('aspect'); }}
            aria-label={`Frame shape ${project.aspect}. Change`}
            className="ui-chip h-7 shrink-0 gap-1 px-2.5 text-[12px] font-medium tabular"
          >
            {project.aspect} <span aria-hidden className="text-[10px] text-ink-faint">▾</span>
          </button>
        ) : (
        <div className="ui-seg items-center" role="group" aria-label="Aspect ratio">
          {ASPECTS.map((aspect) => (
            <AspectButton
              key={aspect}
              aspect={aspect}
              active={project.aspect === aspect}
              onSelect={setAspect}
            />
          ))}
        </div>
        )}

        <UndoRedo />
      </div>

      {/* The open design's name, renamed in place (D-099); the list of designs is "All designs", in the menu (D-215). */}
      <ProjectTitle />

      <div className="ml-auto flex items-center gap-2">
        {/*
          * The save state, shown only when it is not the boring one.
          *
          * "Saved" as a permanent badge is noise that stops being read within
          * a minute, which is the worst possible state for the one indicator
          * that has to be believed when it says *not* saved (§16).
          */}
        <SaveBadge state={save} quiet={cloudSaysSaved} />
        {/* Cloud save (D-195): only while signed in. */}
        <CloudBadge />
        {/* Only where there is a keyboard (D-161); a touch screen finds its gestures in the menu. */}
        {caps.keyboard && (
          <button
            type="button"
            onClick={() => { useOverlays.getState().setShortcutsOpen(true); }}
            title="Keyboard shortcuts (?)"
            aria-label="Keyboard shortcuts"
            className="ui-iconbtn ui-iconbtn--edge size-7 rounded-full text-[12px] font-semibold"
          >
            ?
          </button>
        )}
        {/* Share with the team (D-205), then Comments (D-202), beside Export: private notes on a design not shared (D-210). */}
        <ShareButton />
        <CommentsButton />
        <ExportButton />
        {/*
          * The account (D-175): its circle at the end of the bar, and in its
          * menu the plan with the Free/Pro test switch (§12), the theme and
          * Sign out, which used to sit loose here. "Nothing leaves your
          * device" is said there, as how it works today, and still where the
          * photos arrive (§9).
          */}
        <AccountButton />
      </div>
    </header>
  );
}

function ExportButton(): React.JSX.Element {
  const setExporting = useEditor((s) => s.setExporting);
  // Its shortcut as this device writes it, and only where there is a keyboard (D-161).
  const { keyboard } = useInputCaps();
  return (
    <button
      type="button"
      onClick={() => { setExporting(true); }}
      data-tour="export"
      title={keyboard ? `Export (${chord('mod+E')})` : 'Export'}
      // The studio's main action, in the accent it shares only with Play (D-176, D-182).
      className="ui-btn ui-btn--cta"
    >
      Export
    </button>
  );
}

/** §13's ⌘Z/⌘⇧Z, surfaced so the history is visible rather than folklore. */
function UndoRedo(): React.JSX.Element {
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const history = useEditor((s) => s.history);

  const undoName = history.past.at(-1)?.label ?? null;
  const redoName = history.future[0]?.label ?? null;

  return (
    <div className="flex items-center gap-0.5">
      <HistoryButton
        onClick={undo}
        disabled={undoName === null}
        label={undoName === null ? 'Nothing to undo' : `Undo ${undoName}`}
      >
        ↶
      </HistoryButton>
      <HistoryButton
        onClick={redo}
        disabled={redoName === null}
        label={redoName === null ? 'Nothing to redo' : `Redo ${redoName}`}
      >
        ↷
      </HistoryButton>
    </div>
  );
}

function HistoryButton({
  onClick,
  disabled,
  label,
  children,
}: {
  onClick: () => void;
  disabled: boolean;
  label: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="ui-iconbtn size-7 text-[15px]"
    >
      {children}
    </button>
  );
}

/**
 * §1.1 / §1.2. Image and Video (D-155), named for what each makes. Switching
 * to Video keeps the image as scene 1 and lets you add more; switching back
 * keeps scene 1 and the layers over it, and sets the rest aside.
 *
 * That loses scenes, so a video of more than one scene, or with sound, asks
 * first, and the switch is one undo away (`switchMode`, D-168).
 */
function ModeSwitch({ viewOnly }: { readonly viewOnly: boolean }): React.JSX.Element {
  const mode = useEditor((s) => s.project.mode);
  const sceneCount = useEditor((s) => s.project.scenes.length);

  return (
    // Inside the Home pill's track (D-217), so no track of its own.
    <div className={`flex gap-[2px] ${viewOnly ? VIEW_ONLY_DIM : ''}`} role="group" aria-label="Mode" {...inertWhen(viewOnly)}>
      {(['showcase', 'motionAd'] as const).map((m) => {
        const active = mode === m;
        const lossy = m === 'showcase' && sceneCount > 1;
        return (
          <button
            key={m}
            type="button"
            aria-current={active}
            aria-pressed={active}
            onClick={() => { if (!active) switchMode(m); }}
            title={
              lossy
                ? `${MODE_COPY[m].label} keeps scene 1 and the layers over it, and sets the other ${sceneCount - 1} aside. It asks first, and can be undone.`
                : MODE_COPY[m].hint
            }
            className="ui-seg-opt whitespace-nowrap px-2.5 py-1 text-[12px]"
          >
            {MODE_COPY[m].label}
          </button>
        );
      })}
    </div>
  );
}

function AspectButton({
  aspect,
  active,
  onSelect,
}: {
  aspect: Aspect;
  active: boolean;
  onSelect: (a: Aspect) => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={() => { onSelect(aspect); }}
      aria-pressed={active}
      className="ui-seg-opt px-2 py-1 text-[11px] tabular"
    >
      {aspect}
    </button>
  );
}

/**
 * `quiet`: signed in, the cloud badge beside it already says "Saved to your
 * account" (or "Saving…"), so a second "Saved" would only repeat it. The
 * element stays, so the device's own state is still there to read.
 */
function SaveBadge({ state, quiet = false }: { state: SaveState; quiet?: boolean }): React.JSX.Element | null {
  if (state === 'idle' || state === 'saved') {
    return (
      <span className="text-[11px] text-ink-faint" data-save-state={state}>
        {state === 'saved' && !quiet ? 'Saved' : ''}
      </span>
    );
  }

  const failed = state === 'failed';
  return (
    <span
      data-save-state={state}
      role={failed ? 'alert' : undefined}
      className="rounded-sm px-1.5 py-0.5 text-[10px] font-semibold"
      style={
        failed
          ? { background: 'var(--c-pro-soft)', color: 'var(--c-danger)' }
          : { color: 'var(--c-ink-faint)' }
      }
    >
      {failed ? 'Not saved' : 'Saving…'}
    </span>
  );
}

/**
 * The menu (D-141), the same three lines a phone has, at the start of the
 * bar: everything about the project as a whole — new, open, save to a file,
 * copies — and help, kept out of the bar so the bar stays about the work.
 */
function AppMenu(): React.JSX.Element {
  const { startNew, makeCopy } = useProjectActions();
  const file = useProjectFile();
  const setProjectsOpen = useEditor((s) => s.setProjectsOpen);
  const theme = useEditor((s) => s.theme);
  const setTheme = useEditor((s) => s.setTheme);
  const openMenu = useOverlays((o) => o.openMenu);

  const open = (event: React.MouseEvent<HTMLButtonElement>): void => {
    const box = event.currentTarget.getBoundingClientRect();
    // Sharing with the team (D-202): the person's own project, on a team whose role can share.
    const account = cloudAccount();
    const projectId = useEditor.getState().project.id;
    const link = teamLinkOf(projectId);
    const team = currentTeam();
    const sharing = account === null ? [] : link !== null && link.ownerId === account
      ? [{ label: 'Stop sharing with team', hint: 'It stays in All designs', onSelect: () => { void unshareOpenProject(account); } }]
      : link === null && team !== null && team.active && canEditTeamDesign(team.role, false)
        ? [{ label: 'Share with team', hint: 'Everyone on your team can open it and comment', onSelect: () => { void shareOpenProject(); } }]
        : [];
    openMenu({
      x: box.left,
      y: box.bottom + 4,
      title: BRAND.name,
      items: [
        { label: MODE_COPY.showcase.newProject, hint: MODE_COPY.showcase.newHint, onSelect: () => { void startNew('template'); } },
        { label: MODE_COPY.motionAd.newProject, hint: MODE_COPY.motionAd.newHint, onSelect: () => { void startNew('blank'); } },
        { label: 'All designs', hint: 'Open, copy or delete', onSelect: () => { setProjectsOpen(true); } },
        { kind: 'separator' },
        { label: 'Save design file', hint: `${BRAND.projectFile.extension}, to keep or share`, onSelect: file.save },
        { label: 'Open design file…', onSelect: file.open },
        { kind: 'separator' },
        { label: 'Rename…', onSelect: () => { useOverlays.getState().askRename(); } },
        { label: 'Save as…', hint: 'A new copy you keep working on', onSelect: () => { useOverlays.getState().setSaveAsOpen(true); } },
        { label: 'Make a copy', hint: 'A copy in your list; you stay here', onSelect: () => { void makeCopy(); } },
        // Signed in, the account keeps versions of the project (D-195).
        ...(cloudAccount() === null ? [] : [{ label: 'Version history…', hint: 'Earlier saves in your account', onSelect: openVersionHistory }]),
        ...sharing,
        { kind: 'separator' },
        { label: 'Show the quick start', onSelect: () => { showQuickStart(); } },
        // The help that fits the device (D-161): its keys, or its gestures on a touch screen alone.
        readInputCaps().keyboard
          ? { label: 'Keyboard shortcuts', hint: '?', onSelect: () => { useOverlays.getState().setShortcutsOpen(true); } }
          : { label: 'Touch gestures', onSelect: () => { useOverlays.getState().setShortcutsOpen(true); } },
        { label: theme === 'dark' ? 'Light theme' : 'Dark theme', onSelect: () => { setTheme(theme === 'dark' ? 'light' : 'dark'); } },
      ],
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={open}
        aria-label="Menu"
        // Says what is in it (D-172): New image and New video are how to start afresh.
        title="Menu: New image, New video, All designs, Save"
        data-app-menu
        className="ui-iconbtn size-9 shrink-0 text-ink"
      >
        <svg aria-hidden width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </button>
      {file.input}
    </>
  );
}
