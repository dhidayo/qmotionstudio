import { useState } from 'react';
import { FRAME_SIZES } from '@/export/sizes';
import { ASPECTS, type Aspect } from '@/core/types';
import type { PreviewClock } from '@/core/time/clock';
import { useEditor } from '@/state/store';
import { MODE_COPY } from '@/ui/shell/modeLabels';
import { switchMode } from '@/ui/shell/switchMode';
import { useOverlays, type PhonePanel } from '@/ui/shell/overlays';
import { ScenePicker } from '@/ui/timeline/ScenePicker';
import { LibraryRail } from '@/ui/library/LibraryRail';
import { PhotosTab } from '@/ui/inspector/tabs/PhotosTab';
import { TextTab } from '@/ui/inspector/tabs/TextTab';
import { MotionTab } from '@/ui/inspector/tabs/MotionTab';
import { LookTab } from '@/ui/inspector/tabs/LookTab';
import { ElementsList } from '@/ui/inspector/ElementsList';
import { OverlayPanel } from '@/ui/inspector/OverlayPanel';
import { AudioPanel } from '@/ui/inspector/AudioPanel';
import { TimelineEffectPanel } from '@/ui/effects/EffectEditors';
import { Timeline } from '@/ui/timeline/Timeline';
import { AddBar } from '@/ui/editing/AddBar';
import { MAX_NAME, useProjectActions } from '@/ui/projects/useProjectActions';
import { SectionTabs } from '@/ui/inspector/controls';
import { BottomSheet } from './BottomSheet';
import { PhoneTeamRows } from './PhoneTeamRows';
import { TierSwitch } from '@/ui/shell/TierSwitch';
import { useProjectFile } from '@/ui/projects/useProjectFile';
import { showQuickStart } from '@/ui/onboarding/quickStartState';
import { readInputCaps } from '@/ui/shell/platform';
import { TRANSITION_KINDS, usesDirection } from '@/core/render/transitions';
import * as actions from '@/document/actions';
import { TRANSITION_LABELS } from '@/ui/timeline/transitionLabels';
import { Icon } from './Icon';
import { useCloudAccount } from '@/cloud/sync';
import { openVersionHistory } from '@/ui/cloud/VersionHistory';
import { BRAND } from '@/brand';
import { goHome } from '@/ui/shell/goHome';
import { openSwitcher } from '@/switcher/switcherState';
import { inertWhen, useViewOnly, VIEW_ONLY_DIM } from '@/ui/team/viewOnly';
import { ViewOnlyNote } from '@/ui/team/ViewOnlyNote';
import { CHANGE_HINT, CHANGE_LABEL, DESCRIBE_HINT, DESCRIBE_LABEL, aiOffered, openChangeByAsking, openDescribeDesign, useAi } from '@/ai/status';

/**
 * Every phone panel, one at a time, each a bottom sheet (D-109). The panels
 * are the same components as the desktop inspector's — only the box they sit
 * in is the phone's.
 */
export function PhonePanels({
  clock,
  scenePicker: drawsScenePicker = true,
}: {
  clock: PreviewClock;
  /** False where the timeline is always on screen and draws its own (a computer). */
  scenePicker?: boolean;
}): React.JSX.Element | null {
  const panel = useOverlays((o) => o.phonePanel);
  const picking = useOverlays((o) => o.scenePicker);
  const openScenePicker = useOverlays((o) => o.openScenePicker);
  /*
   * The scene-design picker lives in the timeline on a computer, and a
   * phone's timeline is folded away — so it is drawn here unless the full
   * timeline is open and drawing its own.
   */
  const scenePicker = drawsScenePicker && picking !== null && panel !== 'timeline'
    ? <ScenePicker mode={picking} onClose={() => { openScenePicker(null); }} />
    : null;
  if (panel === null) return scenePicker;
  return <>{scenePicker}<Panel panel={panel} clock={clock} /></>;
}

function Panel({ panel, clock }: { panel: PhonePanel; clock: PreviewClock }): React.JSX.Element {
  const close = useOverlays((o) => o.openPhonePanel);
  const section = useOverlays((o) => o.phoneSection);
  const template = useEditor((s) => s.template);
  const mode = useEditor((s) => s.project.mode);
  const done = (): void => { close(null); };
  // Long panels show one section at a time on a phone (D-114).
  const tabs = (body: React.ReactNode): React.JSX.Element => <SectionTabs initial={section}>{body}</SectionTabs>;
  /*
   * In a video of several scenes, which one the panel is changing (D-166):
   * the main tools act on the selected scene, so their panels say which.
   */
  const scene = useEditor((s) => (s.project.mode === 'motionAd' && s.project.scenes.length > 1 ? s.selectedScene + 1 : null));
  const of = (name: string): string => (scene === null ? name : `${name} · Scene ${scene}`);
  /*
   * A team design this person cannot change (D-203): the panels that change
   * it say so rather than open, should one be asked for. The menu and the
   * timeline (to look at, its rows inert) still open.
   */
  const viewOnly = useViewOnly();
  if (viewOnly && panel !== 'project' && panel !== 'timeline') {
    return <BottomSheet title="View only" onClose={done}><ViewOnlyNote className="text-[14px]" /></BottomSheet>;
  }

  switch (panel) {
    case 'designs':
      return (
        <BottomSheet title={MODE_COPY[mode].choose} onClose={done} tall>
          <LibraryRail variant="sheet" onPicked={done} />
        </BottomSheet>
      );
    case 'photos':
      return <BottomSheet title={of('Photos')} onClose={done} tall>{tabs(<PhotosTab template={template} />)}</BottomSheet>;
    case 'text':
      return <BottomSheet title={of('Text')} onClose={done} tall>{tabs(<TextTab template={template} />)}</BottomSheet>;
    case 'effects':
    case 'motion':
      return <BottomSheet title={of('Effects')} onClose={done} tall>{tabs(<MotionTab template={template} />)}</BottomSheet>;
    case 'style':
      return <BottomSheet title={of('Style')} onClose={done} tall>{tabs(<LookTab template={template} />)}</BottomSheet>;
    case 'element':
      return <ElementPanel onClose={done} section={section} />;
    // Everything in the design or the scene, to pick (D-167); a pick closes it, so the element's tools are in view.
    case 'elements':
      return <BottomSheet title={of('Elements')} onClose={done}><ElementsList onPicked={done} /></BottomSheet>;
    case 'add':
      return <AddPanel onClose={done} />;
    case 'aspect':
      return <AspectPanel onClose={done} />;
    case 'project':
      return <ProjectPanel onClose={done} />;
    case 'scene':
      return <SceneTimingPanel onClose={done} />;
    case 'timeline':
      return (
        <BottomSheet title="Timeline" onClose={done} tall>
          <div className="-mx-3"><Timeline clock={clock} embedded /></div>
        </BottomSheet>
      );
  }
}

/** The settings of whatever is selected. */
function ElementPanel({ onClose, section }: { onClose: () => void; section: string | null }): React.JSX.Element {
  const template = useEditor((s) => s.template);
  const overlay = useEditor((s) => s.selectedOverlay);
  const audio = useEditor((s) => s.selectedAudio);
  const effect = useEditor((s) => s.selectedEffect);
  const slot = useEditor((s) => s.selectedSlot);
  const body = overlay !== null ? <OverlayPanel />
    : audio !== null ? <AudioPanel />
    : effect !== null ? <TimelineEffectPanel />
    : slot?.startsWith('photo:') === true ? <PhotosTab template={template} />
    // A design's part has its settings in Style (D-159).
    : slot?.startsWith('shape:') === true ? <LookTab template={template} />
    : <TextTab template={template} />;
  return <BottomSheet title="Settings" onClose={onClose} tall><SectionTabs initial={section}>{body}</SectionTabs></BottomSheet>;
}

// Named and placed as Export's Sizes say it (D-191): one wording for a shape everywhere.
const shapeLine = (aspect: Aspect): string => `${FRAME_SIZES[aspect].name} · ${FRAME_SIZES[aspect].platforms}`;

/**
 * The frame shape, chosen from one button rather than five in a row. Each
 * shape is a row on the shared look (D-179): the chosen one ringed in ink on
 * the grey tint, never the accent, which the studio spends on Export.
 */
function AspectPanel({ onClose }: { onClose: () => void }): React.JSX.Element {
  const aspect = useEditor((s) => s.project.aspect);
  const setAspect = useEditor((s) => s.setAspect);
  return (
    <BottomSheet title="Frame shape" onClose={onClose}>
      <div className="grid gap-1.5">
        {[...ASPECTS].reverse().map((value) => {
          const [w, h] = value.split(':').map(Number) as [number, number];
          const on = value === aspect;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={on}
              onClick={() => { setAspect(value); onClose(); }}
              className={`ui-row flex min-h-11 items-center gap-3 px-3 py-2.5 text-left ${on ? 'row-on' : ''}`}
            >
              <span className="grid w-9 place-items-center">
                <span aria-hidden className={`block rounded-mark border-2 ${on ? 'border-ink' : 'border-ink-faint'}`} style={{
                  width: w >= h ? 30 : (30 * w) / h,
                  height: h >= w ? 30 : (30 * h) / w,
                }} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold tabular">{value}</span>
                <span className="block text-[13px] text-ink-muted">{shapeLine(value)}</span>
              </span>
              {on && <Icon name="check" size={18} />}
            </button>
          );
        })}
      </div>
    </BottomSheet>
  );
}

/**
 * Adding, on a phone: the add bar's own items as a grid (D-153), so the phone
 * and the computer never disagree about what can be added. A video's starts
 * with + Scene; photos are the Photos tool's (D-162).
 */
function AddPanel({ onClose }: { onClose: () => void }): React.JSX.Element {
  return (
    <BottomSheet title="Add" onClose={onClose}>
      <AddBar variant="grid" onDone={onClose} />
    </BottomSheet>
  );
}

/** Everything about the project, and everything that used to crowd the top bar. */
function ProjectPanel({ onClose }: { onClose: () => void }): React.JSX.Element {
  const name = useEditor((s) => s.project.name);
  const mode = useEditor((s) => s.project.mode);
  const theme = useEditor((s) => s.theme);
  const setTheme = useEditor((s) => s.setTheme);
  const { rename, saveAs, makeCopy, startNew } = useProjectActions();
  const file = useProjectFile();
  const cloud = useCloudAccount();
  const [draft, setDraft] = useState(name);
  const viewOnly = useViewOnly();
  const describeOn = useAi((s) => aiOffered(s.status, 'design'));
  const changeOn = useAi((s) => aiOffered(s.status, 'change'));

  // A menu's row (D-179): the shared item, a thumb's 44px, a sunk band when pressed.
  const row = (label: string, run: () => void, hint?: string): React.JSX.Element => (
    <button type="button" onClick={run} className="ui-menu-item flex min-h-11 w-full items-center justify-between gap-3 px-2 py-2.5 text-left text-[15px] hover:bg-sunk active:bg-sunk">
      <span>{label}</span>
      {hint !== undefined && <span className="shrink-0 text-[13px] text-ink-faint">{hint}</span>}
    </button>
  );

  return (
    <BottomSheet title="Menu" onClose={onClose} tall>
      <label className="block text-[13px] font-medium text-ink-muted" htmlFor="phone-project-name">Name</label>
      <input
        id="phone-project-name"
        value={draft}
        maxLength={MAX_NAME}
        onChange={(event) => { setDraft(event.target.value); }}
        onBlur={() => { void rename(draft); }}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        // The shared field (D-179): its own outline and the focus colour's ring.
        className="ui-field mt-1 min-h-11 w-full px-3 py-2 text-[15px]"
      />

      <div className="mt-4 text-[13px] font-medium text-ink-muted" id="phone-mode-label">Mode</div>
      <div
        className={`mt-1 grid grid-cols-2 gap-1.5 ${viewOnly ? VIEW_ONLY_DIM : ''}`}
        role="group"
        aria-labelledby="phone-mode-label"
        // The mode is the design's, so a team design this person cannot change keeps its own (D-203).
        {...inertWhen(viewOnly)}
      >
        {(['showcase', 'motionAd'] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => { switchMode(m); onClose(); }}
            // Rows on the shared look (D-179): the chosen mode ringed in ink and bold, never the accent.
            className={`ui-row min-h-11 px-2 py-2.5 text-[15px] ${mode === m ? 'row-on font-semibold' : ''}`}
          >
            {MODE_COPY[m].label}
            <span className="block text-[12px] font-normal text-ink-muted">{MODE_COPY[m].subtitle}</span>
          </button>
        ))}
      </div>

      <div className="mt-4 border-y border-edge py-1">
        {row(MODE_COPY.showcase.newProject, () => { void startNew('template'); onClose(); }, MODE_COPY.showcase.newHint)}
        {row(MODE_COPY.motionAd.newProject, () => { void startNew('blank'); onClose(); }, MODE_COPY.motionAd.newHint)}
        {/* AI design (D-230): only while it is switched on. */}
        {describeOn && row(DESCRIBE_LABEL, () => { onClose(); openDescribeDesign(); }, DESCRIBE_HINT)}
        {changeOn && row(CHANGE_LABEL, () => { onClose(); openChangeByAsking(); }, CHANGE_HINT)}
        {/* The quick switcher (D-222): find a design and open it; Manage designs is in it. */}
        {row('Find a design', () => { onClose(); openSwitcher(); })}
        {/* Home (D-213, D-215): also the logo in the bar, on every phone and plan (D-231). */}
        {row('Home', () => { onClose(); goHome(); })}
        {/* The Inbox, and Share on a narrow phone, for someone on a team (D-231). */}
        <PhoneTeamRows onClose={onClose} />
        {row('Save design file', () => { file.save(); }, BRAND.projectFile.extension)}
        {row('Open design file…', () => { file.open(); })}
        {row('Save as a copy and keep working on it', () => { void saveAs(`${name} copy`); onClose(); })}
        {row('Make a copy', () => { void makeCopy(); onClose(); })}
        {/* Signed in, the account keeps versions of the project (D-195). */}
        {cloud !== null && row('Version history…', () => { onClose(); openVersionHistory(); }, 'In your account')}
        {row('Show the quick start', () => { showQuickStart(); onClose(); })}
        {/* Help in the device's own terms (D-161): its gestures, or its keys once a keyboard is attached. */}
        {row(readInputCaps().keyboard ? 'Keyboard shortcuts' : 'Touch gestures', () => { onClose(); useOverlays.getState().setShortcutsOpen(true); })}
        {row(theme === 'dark' ? 'Light theme' : 'Dark theme', () => { setTheme(theme === 'dark' ? 'light' : 'dark'); })}
      </div>
      <div className="mt-4 flex items-center justify-between gap-3">
        <div className="text-[15px]">
          Plan
          <span className="block text-[12px] text-ink-faint">Test switch — try Free and Pro.</span>
        </div>
        <TierSwitch size="large" />
      </div>
      {file.input}
      <p className="mt-3 text-[13px] text-ink-faint">
        {cloud === null
          ? 'Your photos stay on your device. Nothing is uploaded. Save a design file to keep a copy anywhere.'
          : 'Your designs and photos are saved on this device and to your account, so they open on your other devices.'}
      </p>
    </BottomSheet>
  );
}

/**
 * A scene's length and how it arrives (D-133): the phone's Timing tool, and
 * on a computer "Length and transition…" in the scene's menu, as a small
 * window (D-162) — the timeline's scene bar that held these is gone.
 */
function SceneTimingPanel({ onClose }: { onClose: () => void }): React.JSX.Element {
  const index = useEditor((s) => s.selectedScene);
  const scene = useEditor((s) => s.project.scenes[s.selectedScene]);
  const template = useEditor((s) => s.template);
  const dispatch = useEditor((s) => s.dispatch);
  const endInteraction = useEditor((s) => s.endInteraction);
  if (!scene) return <BottomSheet title="Scene" onClose={onClose}><p className="ui-empty">No scene selected.</p></BottomSheet>;
  const bounds = { min: template?.minDurationMs ?? 1_000, max: template?.maxDurationMs ?? 60_000 };
  const transition = scene.transitionIn;
  // The shared chip at a thumb's 44px, the chosen one filled in ink (D-179).
  const chip = (on: boolean): string => `ui-chip ui-chip--pick min-h-11 justify-center px-1.5 text-[14px] ${on ? 'chip-on' : ''}`;

  return (
    <BottomSheet title={`Scene ${index + 1}`} onClose={onClose}>
      <label className="block text-[15px]" htmlFor="phone-scene-length">
        Length <span className="tabular text-ink-muted">· {(scene.durationMs / 1000).toFixed(1)}s</span>
      </label>
      <input
        id="phone-scene-length"
        type="range"
        min={bounds.min}
        max={bounds.max}
        step={100}
        value={scene.durationMs}
        aria-label="Scene length"
        onChange={(e) => { dispatch(actions.setSceneDurationAt(index, Number(e.target.value), bounds)); }}
        onPointerUp={endInteraction}
        className="ui-range mt-1 w-full"
      />

      {index === 0 ? (
        <p className="mt-4 text-[13px] text-ink-muted">The first scene is where the video starts, so it has no way in.</p>
      ) : (
        <>
          <div className="mt-4 text-[15px]" id="phone-transition-kind">How it arrives</div>
          <div className="mt-1.5 grid grid-cols-4 gap-1.5" role="group" aria-labelledby="phone-transition-kind">
            {TRANSITION_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={(transition?.kind ?? 'crossFade') === kind}
                onClick={() => { dispatch(actions.setSceneTransition(index, { kind })); endInteraction(); }}
                className={chip((transition?.kind ?? 'crossFade') === kind)}
              >
                {TRANSITION_LABELS[kind]}
              </button>
            ))}
          </div>
          {transition !== null && transition.kind !== 'cut' && (
            <>
              <label className="mt-4 block text-[15px]" htmlFor="phone-transition-length">
                Over <span className="tabular text-ink-muted">· {(transition.durationMs / 1000).toFixed(2)}s</span>
              </label>
              <input
                id="phone-transition-length"
                type="range"
                min={100}
                max={1_500}
                step={50}
                value={transition.durationMs}
                aria-label="Transition length"
                onChange={(e) => { dispatch(actions.setSceneTransition(index, { durationMs: Number(e.target.value) })); }}
                onPointerUp={endInteraction}
                className="ui-range mt-1 w-full"
              />
            </>
          )}
          {transition !== null && usesDirection(transition.kind) && (
            <>
              <div className="mt-4 text-[15px]" id="phone-transition-from">From</div>
              <div className="mt-1.5 grid grid-cols-4 gap-1.5" role="group" aria-labelledby="phone-transition-from">
                {(['left', 'right', 'up', 'down'] as const).map((direction) => (
                  <button
                    key={direction}
                    type="button"
                    aria-pressed={(transition.direction ?? 'left') === direction}
                    onClick={() => { dispatch(actions.setSceneTransition(index, { direction })); endInteraction(); }}
                    className={`${chip((transition.direction ?? 'left') === direction)} capitalize`}
                  >
                    {direction}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </BottomSheet>
  );
}
