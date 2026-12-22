import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RenderRig } from '@/core/render/rig';
import type { PreviewClock } from '@/core/time/clock';
import type { Project } from '@/document/types';
import type { MediaStore } from '@/media/store';
import { sceneSpans, timelineSpanMs, totalDurationMs } from '@/document/select/timeline';
import { useEditor } from '@/state/store';
import { posterUrl } from '@/templates/manifest';
import { Artboard } from '@/ui/artboard/Artboard';
import { PerfOverlay } from '@/dev/PerfOverlay';
import { renderParams } from '@/dev/renderParams';
import { ScrubBar } from '@/ui/artboard/ScrubBar';
import { useOverlays } from '@/ui/shell/overlays';
import { useClockFrames } from '@/ui/hooks/useClockFrames';
import { useClockEnded } from '@/ui/hooks/useClockEnded';
import { PurposeBar } from '@/ui/shell/PurposeBar';
import { Icon } from './Icon';
import { PaceButton } from '@/ui/artboard/PaceControl';
import { PhonePanelsPart } from './phonePanelsPart';
import { PhoneToolbar } from './PhoneToolbar';
import { PhoneTopBar } from './PhoneTopBar';
import { TeamDesignBanner } from '@/ui/team/TeamDesignBanner';
import { inertWhen, useViewOnly, VIEW_ONLY_DIM } from '@/ui/team/viewOnly';
import { continueAsVideo } from '@/ui/editing/commands';
import { useSceneTipOpen } from '@/ui/onboarding/SceneTip';
import { useSceneReorder } from '@/ui/timeline/useSceneReorder';
import { useSceneStills } from '@/ui/timeline/useSceneStills';
import { anyMotion } from '@/ui/timeline/timelineRows';
import * as actions from '@/document/actions';

/**
 * The editor on a phone (D-109): a layout of its own, not the desktop one
 * squeezed.
 *
 * Laid out the way phone video editors are — CapCut is the model the person
 * asked for: one-row top bar, the picture as large as the screen allows, a
 * transport line under it, the scene strip (a video only), and a toolbar of
 * labelled icons along the bottom that turns into the selected thing's tools.
 * Every panel is a bottom sheet over the picture, never a column beside it.
 *
 * There is no row of big start buttons above the toolbar any more (D-162):
 * "On smaller screens, the timeline section covers largest part of the screen
 * when indeed it should have been the work area." Each of them is in the
 * toolbar once — the designs as its first tool, photos as Photos, a scene at
 * the top of its Add sheet — and their height went back to the picture.
 */
/**
 * Safari's own pinch-to-zoom of the page, stopped only where the pinch starts
 * on the picture (D-113, D-193). There the pinch zooms the picture's view; and
 * `touch-action` alone does not stop the page zooming on older iPhones. Pinched
 * anywhere else, the page zooms as any page does (WCAG 1.4.4).
 */
function useNoPageZoomOnStage(stage: React.RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const stop = (event: Event): void => {
      if (event.target instanceof Node && stage.current?.contains(event.target)) event.preventDefault();
    };
    document.addEventListener('gesturestart', stop);
    return () => { document.removeEventListener('gesturestart', stop); };
  }, [stage]);
}

export function PhoneLayout({
  project,
  clock,
  rig,
  media,
}: {
  project: Project;
  clock: PreviewClock;
  rig: RenderRig;
  media: MediaStore;
}): React.JSX.Element {
  const stage = useRef<HTMLElement>(null);
  useNoPageZoomOnStage(stage);
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col" data-layout="phone">
      <PhoneTopBar />
      {/* A team design this person can only view (D-202). */}
      <TeamDesignBanner phone />
      {/*
        * Upright, one column: Purpose, the picture, then the controls under it.
        * Turned sideways (D-193), the picture takes the left and the controls
        * stand in a column on the right (`.phone-body` in index.css): one
        * column there left the picture 50 pixels wide. The order in the page
        * is the same either way, so Tab goes the same way round.
        */}
      <div className="phone-body flex min-h-0 flex-1 flex-col">
        <PurposeBar variant="phone" />
        {/* Notices sit at the foot of the stage, over the picture's margin, never over a control (D-176). */}
        <main ref={stage} id="studio-main" tabIndex={-1} className="phone-stage relative min-h-0 flex-1 touch-none bg-stage outline-none" data-toast-anchor data-phone-stage>
          <Artboard project={project} clock={clock} rig={rig} media={media} padding={12} />
          {/* §14's readout on a phone too, when asked for with ?perf=1 (D-171); never by default, even in development. */}
          {/* On a phone only when asked (?perf=1), and only on the development server (D-232). */}
          {import.meta.env.DEV && renderParams().perf && <PerfOverlay rig={rig} />}
        </main>
        <div className="phone-side contents" data-phone-side>
          {/* A test release is open to anyone with the link, so it says what it is, on one line in its own strip under
              the stage, so it never lies over the picture on any phone (D-194). Muted, so it clears 4.5:1; the link is
              24 pixels tall (WCAG 2.5.8). */}
          <p
            data-disclaimer
            className="flex h-6 shrink-0 items-center justify-center truncate bg-stage px-3 text-center text-[11px] text-ink-muted"
          >
            <span className="truncate">In development: use at your own risk.</span>&nbsp;
            <a href="/terms" target="_blank" rel="noopener" className="inline-flex h-6 shrink-0 items-center underline">Terms<span className="sr-only"> (opens in a new tab)</span></a>
          </p>
          {/* A container, so the line fits the width it is given: the screen upright, the column sideways. */}
          <div className="@container shrink-0">
            <PhoneTransport clock={clock} />
          </div>
          {project.mode === 'motionAd' ? <PhoneTimeline clock={clock} /> : <ScrubBar clock={clock} variant="phone" />}
          <PhoneToolbar />
        </div>
      </div>
      <PhonePanelsPart clock={clock} />
    </div>
  );
}

/** Time, play and undo — the line under the picture. */
function PhoneTransport({ clock }: { clock: PreviewClock }): React.JSX.Element {
  const [playing, setPlaying] = useState(clock.playing);
  const shownPlaying = useRef(clock.playing);
  // An image that has played once offers Replay (D-155).
  const ended = useClockEnded(clock);
  const now = useRef<HTMLSpanElement>(null);
  const durationMs = useEditor((s) => totalDurationMs(s.project));
  const corporate = useEditor((s) => s.project.mode === 'motionAd');
  // Subscribed so the arrows enable and disable as the history changes.
  useEditor((s) => s.history);
  const { undo, redo, canUndo, canRedo } = useEditor.getState();
  // A team design this person cannot change (D-203): Play and the pace work; Elements, + Video mode and the history do not.
  const viewOnly = useViewOnly();

  // The time is written straight to the page each frame (D-112); only the
  // play/pause icon is React state, and it changes when playback does.
  useClockFrames(clock, (timeMs, isPlaying) => {
    if (now.current) now.current.textContent = clockTime(Math.min(timeMs, durationMs));
    if (isPlaying !== shownPlaying.current) {
      shownPlaying.current = isPlaying;
      setPlaying(isPlaying);
    }
  });

  return (
    // On the shared classes and the studio's calm palette (D-176): ink and hairlines, no accent.
    // Play sits in the middle; under 380 pixels the line becomes a plain row with gaps instead, so no control ever
    // lies over another on a small phone (D-194). Measured on the line's own width, not the screen's (D-193), so the
    // column of a phone held sideways gets the same care.
    <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-1 border-t border-edge bg-panel px-3 py-0.5 @max-[379px]:flex @max-[379px]:justify-between @max-[379px]:px-2" data-phone-transport>
      <span className="flex min-w-0 items-center gap-1.5 @max-[379px]:gap-1">
        {/* The line also holds Elements, so the time stands over its length rather than beside it (D-167). */}
        <span className="tabular flex flex-col whitespace-nowrap text-[12px] leading-tight text-ink-muted" data-phone-time>
          <span ref={now} className="text-ink">{clockTime(0)}</span>
          <span className="text-[11px]">of {clockTime(durationMs)}</span>
        </span>
        {/*
          * Everything in the design or the scene, to pick (D-167), beside
          * Play in an image and a video alike and whatever is selected
          * (D-169), so it is always one tap away: the toolbar keeps its six
          * tools, Add is for adding, Style is for the look, and a selection's
          * row is for that one thing. A 44px target around a slimmer pill.
          */}
        <button
          type="button"
          data-phone-elements
          onClick={() => { useOverlays.getState().openPhonePanel('elements'); }}
          {...inertWhen(viewOnly)}
          className={`group flex h-11 shrink-0 items-center ${viewOnly ? VIEW_ONLY_DIM : ''}`}
        >
          {/* Under 380 pixels only the icon shows; the word stays for screen readers, so the name is unchanged. */}
          <span className="ui-chip h-9 gap-1 px-2.5 text-[12px] font-medium group-active:bg-panel-alt @max-[379px]:px-2">
            <Icon name="layers" size={16} />
            <span className="@max-[379px]:sr-only">Elements</span>
          </span>
        </button>
      </span>
      <button
        type="button"
        onClick={() => { if (clock.playing) clock.pause(); else clock.play(); }}
        aria-label={playing ? 'Pause' : ended ? 'Replay' : 'Play'}
        data-play-button
        // The Export colour (D-182): the one thing on the line to find at a glance.
        className="ui-btn ui-btn--cta size-11 rounded-full p-0"
      >
        <Icon name={playing ? 'pause' : ended ? 'replay' : 'play'} size={20} />
      </button>
      <span className="flex min-w-0 items-center justify-end gap-1 @max-[379px]:gap-0">
        {/*
          * The film's pace (D-183), beside Play. An image's line is full
          * (+ Video mode), so its pace sits right under Play, at the end of
          * the slider (ScrubBar).
          */}
        {corporate && <PaceButton phone />}
        {/*
          * A video from this image (D-129, D-155), where the play controls are.
          * "+ Video mode", not "+ Video": it switches the mode, and "+ Video
          * is not self-explanatory" (D-165).
          */}
        {!corporate && (
          <button
            type="button"
            data-continue-video
            onClick={continueAsVideo}
            title="Switch to Video mode: this image becomes scene 1"
            aria-label="Switch to Video mode: this image becomes scene 1"
            {...inertWhen(viewOnly)}
            className={`mr-0.5 flex h-11 items-center ${viewOnly ? VIEW_ONLY_DIM : ''}`}
          >
            {/* A hairline pill in ink: a change of mode, not the screen's main action (D-176). */}
            <span className="ui-btn ui-btn--secondary ui-btn--sm whitespace-nowrap px-1.5 text-[11px]">+ Video mode</span>
          </button>
        )}
        {/* 44px tall, the height of a finger (D-169); narrower, so the line still fits a small phone. */}
        <button type="button" onClick={undo} disabled={viewOnly || !canUndo()} aria-label="Undo" className="ui-iconbtn h-11 w-9 rounded-full text-ink @max-[379px]:w-8">
          <Icon name="undo" size={20} />
        </button>
        <button type="button" onClick={redo} disabled={viewOnly || !canRedo()} aria-label="Redo" className="ui-iconbtn h-11 w-9 rounded-full text-ink @max-[379px]:w-8">
          <Icon name="redo" size={20} />
        </button>
      </span>
    </div>
  );
}

function clockTime(ms: number): string {
  const total = Math.max(0, ms) / 1000;
  const minutes = Math.floor(total / 60);
  const seconds = Math.floor(total % 60);
  const tenths = Math.floor((total * 10) % 10);
  return `${minutes}:${seconds.toString().padStart(2, '0')}.${tenths}`;
}

const TIP_KEY = 'ms.phoneTimelineTip';
/** How long the timeline note stays before it closes itself — long enough to read twice. */
const TIP_SHOWN_MS = 10_000;

/**
 * Corporate Ads' timeline, folded (point 8). A phone is too narrow for five
 * lanes and a picture, so this is the summary — the scenes to scale, where the
 * playhead is, how many layers and effects there are — and one tap opens the
 * whole timeline over the picture when there is real timing work to do.
 */
function PhoneTimeline({ clock }: { clock: PreviewClock }): React.JSX.Element {
  const project = useEditor((s) => s.project);
  const selectedScene = useEditor((s) => s.selectedScene);
  const sceneClip = useEditor((s) => s.sceneClipSelected);
  const selectSceneClip = useEditor((s) => s.selectSceneClip);
  const setPlayhead = useEditor((s) => s.setPlayhead);
  const open = useOverlays((o) => o.openPhonePanel);
  // A team design this person cannot change (D-203): its scenes can be seen and scrubbed, not picked or moved.
  const viewOnly = useViewOnly();
  const durationMs = Math.max(1, timelineSpanMs(project));
  const spans = useMemo(() => sceneSpans(project.scenes), [project.scenes]);
  // Each scene as the person made it, drawn small (D-166).
  const stills = useSceneStills(project);
  const [tip, setTip] = useState(() => !readTipSeen());
  // After the tip about adding scenes, not under it (D-165).
  const sceneTip = useSceneTipOpen();
  const closeTip = useCallback(() => { setTip(false); rememberTipSeen(); }, []);
  // "Space management is important": the note gives the timeline its room
  // back after a few seconds, closed or not, and is not shown again (D-163).
  useEffect(() => {
    if (!tip || sceneTip) return undefined;
    const id = setTimeout(closeTip, TIP_SHOWN_MS);
    return () => { clearTimeout(id); };
  }, [tip, sceneTip, closeTip]);
  const lane = useRef<HTMLDivElement>(null);
  const playhead = useRef<HTMLSpanElement>(null);

  // Moved with the picture, frame by frame, without re-rendering the strip (D-112).
  useClockFrames(clock, (timeMs) => {
    if (playhead.current) playhead.current.style.left = `${(Math.min(timeMs, durationMs) / durationMs) * 100}%`;
  });

  const seekTo = (clientX: number): void => {
    const box = lane.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const at = Math.max(0, Math.min(durationMs, ((clientX - box.left) / box.width) * durationMs));
    clock.pause();
    clock.seek(at);
    setPlayhead(at);
  };

  const fxCount = project.scenes.reduce((n, s) => n + (s.inputs.effects?.length ?? 0), 0) + (project.effects?.length ?? 0);
  const moving = useMemo(() => anyMotion(project), [project]);

  // Scenes rearranged by dragging along the strip (D-130).
  const dispatch = useEditor((s) => s.dispatch);
  const msAt = useCallback((clientX: number): number => {
    const box = lane.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return 0;
    return Math.max(0, Math.min(durationMs, ((clientX - box.left) / box.width) * durationMs));
  }, [durationMs]);
  const reorder = useSceneReorder({
    spans,
    msAt,
    onMove: (from, to) => { dispatch(actions.moveScene(from, to)); selectSceneClip(to); },
  });

  return (
    <div className="shrink-0 border-t border-edge bg-panel px-3 pb-1.5 pt-2" aria-label="Timeline summary" data-phone-timeline>
      <div
        ref={lane}
        className="relative h-11 touch-none select-none"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          seekTo(event.clientX);
        }}
        onPointerMove={(event) => { if (event.buttons !== 0) seekTo(event.clientX); }}
      >
        {spans.map((span) => {
          const on = span.index === selectedScene;
          const still = stills.get(span.scene.id);
          return (
            <button
              key={span.scene.id}
              type="button"
              aria-label={`Scene ${span.index + 1}`}
              aria-pressed={on && sceneClip}
              data-phone-scene={span.index}
              data-still={still === undefined ? 'poster' : 'own'}
              onPointerDown={(event) => { event.stopPropagation(); reorder.handlers(span.index).onPointerDown(event); }}
              onPointerMove={(event) => { event.stopPropagation(); reorder.handlers(span.index).onPointerMove(event); }}
              onPointerUp={(event) => { reorder.handlers(span.index).onPointerUp(event); }}
              onPointerCancel={() => { reorder.handlers(span.index).onPointerCancel(); }}
              onClick={(event) => {
                if (reorder.wasDrag()) return;
                /*
                 * To the moment tapped, inside this scene, and paused there
                 * (D-166): "When I click a scene it selects the entire scene
                 * and I cannot select a specific time during the scene." A
                 * key press (no pointer position) goes to the scene's start.
                 */
                const box = event.currentTarget.getBoundingClientRect();
                const along = event.detail === 0 || box.width <= 0 ? 0 : (event.clientX - box.left) / box.width;
                const at = Math.round(span.startMs + Math.max(0, Math.min(1, along)) * Math.max(0, span.endMs - span.startMs - 1));
                clock.pause();
                clock.seek(at);
                setPlayhead(at);
                // Tapped again, the scene's row of actions goes away; the scene stays chosen (D-166).
                if (on && sceneClip) useEditor.getState().selectScene(span.index);
                else selectSceneClip(span.index);
              }}
              {...inertWhen(viewOnly)}
              className="absolute inset-y-0 overflow-hidden rounded-md border-2 text-left text-[11px] font-semibold"
              style={{
                left: `calc(${(span.startMs / durationMs) * 100}% + 1px)`,
                width: `calc(${((span.endMs - span.startMs) / durationMs) * 100}% - 2px)`,
                borderColor: on && sceneClip ? 'var(--c-accent)' : on ? 'var(--c-edge-strong)' : 'transparent',
                ...(reorder.drag?.from === span.index ? { transform: `translateX(${reorder.drag.dx}px)`, zIndex: 10, opacity: 0.9, boxShadow: 'var(--shadow-lg)' } : {}),
                /*
                 * Each scene as it is, so the strip reads as the video at a
                 * glance (D-166): the design's catalogue poster only until the
                 * scene's own picture has been drawn.
                 */
                backgroundColor: 'var(--c-edge)',
                backgroundImage: `url("${still ?? posterUrl(span.scene.templateId)}")`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
              }}
            >
              <span
                // The scene's number over its picture: the shared label (D-179).
                className="ui-pic-label m-0.5 inline-block px-1.5 text-[10px] leading-4"
              >
                {span.index + 1}
              </span>
            </button>
          );
        })}
        {reorder.drag && reorder.drag.to !== reorder.drag.from && (
          <span aria-hidden className="pointer-events-none absolute -inset-y-1 z-20 w-1 -translate-x-1/2 rounded-full" style={{ left: `${(reorder.drag.markerMs / durationMs) * 100}%`, background: 'var(--c-accent)' }} />
        )}
        <span
          ref={playhead}
          aria-hidden
          data-phone-playhead
          className="pointer-events-none absolute -inset-y-1 left-0 w-0.5 rounded-full"
          style={{ background: 'var(--c-ink)' }}
        />
      </div>
      <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-ink-muted">
        {/* What the full timeline holds — only what is used, as on a computer (D-153). */}
        {project.overlays.length > 0 && <span className="rounded-sm bg-sunk px-1.5 py-0.5">Layers · {project.overlays.length}</span>}
        {fxCount > 0 && <span className="rounded-sm bg-sunk px-1.5 py-0.5">Effects · {fxCount}</span>}
        {moving && <span className="rounded-sm bg-sunk px-1.5 py-0.5">Motion</span>}
        {project.audio.length > 0 && <span className="rounded-sm bg-sunk px-1.5 py-0.5">Music</span>}
        <button
          type="button"
          onClick={() => { open('timeline'); }}
          className="ui-btn ui-btn--quiet ui-btn--sm ml-auto gap-1 px-2 text-[11px] text-ink"
          aria-label="Open the full timeline"
        >
          <Icon name="up" size={14} /> Timeline
        </button>
      </div>
      {tip && !sceneTip && (
        <div className="mt-1.5 flex items-center gap-1 rounded-md bg-sunk py-1 pl-2 pr-1 text-[11px]" role="note">
          <span className="min-w-0 flex-1">
            Detailed timing work is easier on a larger screen. Everything still works here — tap Timeline to open it.
          </span>
          {/* A quiet ×, not a second call to action: the note is a hint, and it goes by itself anyway (D-163). */}
          <button
            type="button"
            onClick={closeTip}
            aria-label="Close tip"
            className="ui-iconbtn size-7 shrink-0 rounded-full"
          >
            <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}

function readTipSeen(): boolean {
  try { return localStorage.getItem(TIP_KEY) === '1'; } catch { return false; }
}

function rememberTipSeen(): void {
  try { localStorage.setItem(TIP_KEY, '1'); } catch {
    // A remembered tip is a convenience; seeing it twice changes nothing.
  }
}
