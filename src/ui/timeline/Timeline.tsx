import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PlayButton } from '@/ui/artboard/PlayButton';
import { PaceButton } from '@/ui/artboard/PaceControl';
import type { PreviewClock } from '@/core/time/clock';
import type { Overlay } from '@/document/types';
import { resolvedAudio, sceneSpans, timelineSpanMs, totalDurationMs } from '@/document/select/timeline';
import { isVoiceClip } from '@/core/audio/duck';
import * as actions from '@/document/actions';
import { posterUrl, summaryFor } from '@/templates/manifest';
import { MAX_TRACKS } from '@/document/select/tracks';
import { useOverlays } from '@/ui/shell/overlays';
import { LongPress } from '@/ui/shell/ContextMenu';
import { useHoldStill } from '@/ui/shell/ClockProvider';
import { elementName, overlayMenu, sceneMenu } from '@/ui/editing/commands';
import { EffectClipView, laneEffects } from './EffectRows';
import { ClipMore, TrimHandle } from './ClipParts';
import { useEditor } from '@/state/store';
import { AddBar } from '@/ui/editing/AddBar';
import { inertWhen, useViewOnly, VIEW_ONLY_DIM } from '@/ui/team/viewOnly';
import { Icon } from '@/ui/mobile/Icon';
import { capturePointer } from './pointerCapture';
import { ScenePicker } from './ScenePicker';
import { OverlayMotionBar, SlotMotionBar } from './MotionLane';
import { useClockFrames } from '@/ui/hooks/useClockFrames';
import { MusicTrack, audioRowsHeight } from './MusicTrack';
import { useSceneReorder } from './useSceneReorder';
import { useSceneStills } from './useSceneStills';
import { ASPECT_RATIO } from '@/core/types';
import { newRowKinds, packEffectLanes, sceneMoves, timelineRows } from './timelineRows';
import { useTimelineFold } from './timelineFold';
import {
  dragResult, formatSeconds, msToPct, pxToMs, rowCount, snap, tickIntervalMs,
  type ClipDrag,
} from './timelineGeometry';

/**
 * The Motion Ads timeline (§1.2).
 *
 * "A track timeline showing overlay layers (L1, L2, …) plus a dedicated music
 * track." Showcase keeps its slider (§1.1) — the two modes genuinely want
 * different instruments, and giving Showcase a track editor for its single
 * scene would be clutter dressed as capability.
 *
 * The playhead and the readout follow the clock frame by frame without
 * re-rendering the panel (D-112) — see `useClockFrames`.
 *
 * It shows only the rows in use (D-153): the ruler and the scenes always; the
 * Layers and Audio groups once something is in them (D-162). It collapses to
 * its header, ruler and scenes. Its header is the one row of actions under
 * the picture: play, the time, Templates, + Photos and everything else that
 * can be added, + Scene among them (D-162).
 */
const SNAP_MS = 100;
/** Pointer slop below which a press counts as a click rather than a drag. */
const CLICK_SLOP_PX = 3;
const MIN_OVERLAY_MS = 300;
/** A scene's picture on its clip: this tall, and never narrower than a 16:9 one (D-170). */
const STILL_H = 20;
const STILL_MIN_W = 36;

export function Timeline({
  clock,
  embedded = false,
}: {
  clock: PreviewClock;
  /** Inside the phone's timeline sheet (D-109): as tall as its rows, no resize edge. */
  embedded?: boolean;
}): React.JSX.Element {
  const project = useEditor((s) => s.project);
  const viewOnly = useViewOnly();
  const dispatch = useEditor((s) => s.dispatch);
  const endInteraction = useEditor((s) => s.endInteraction);
  const selectedScene = useEditor((s) => s.selectedScene);
  const selectedOverlay = useEditor((s) => s.selectedOverlay);
  const selectOverlay = useEditor((s) => s.selectOverlay);
  const selectSceneClip = useEditor((s) => s.selectSceneClip);
  const sceneClipSelected = useEditor((s) => s.sceneClipSelected);
  const selectedEffect = useEditor((s) => s.selectedEffect);
  const selectedSlot = useEditor((s) => s.selectedSlot);
  const targetTrack = useEditor((s) => s.targetTrack);
  const setTargetTrack = useEditor((s) => s.setTargetTrack);
  const openMenu = useOverlays((o) => o.openMenu);
  const openScenePicker = useOverlays((o) => o.openScenePicker);
  /*
   * The scene-design picker, drawn here, open or collapsed: + Scene in the
   * row of actions and "Add a scene after…" or "Change design…" from a
   * scene's menu all open it (D-162).
   */
  const scenePicker = useOverlays((o) => o.scenePicker);
  /** Picking a clip stops the preview where it is (D-110). */
  const holdStill = useHoldStill();
  const showToast = useEditor((s) => s.showToast);

  /*
   * Two different lengths, and conflating them was the bug that made a long
   * music track unmanageable (see timelineSpanMs).
   *
   *   videoMs  what renders and exports — the scenes, minus D-004's overlaps.
   *   durationMs  what the lane has to *show*, which includes audio running
   *               past the end of the video.
   */
  const videoMs = totalDurationMs(project);
  const durationMs = timelineSpanMs(project);
  const overhang = durationMs > videoMs + 1;
  const spans = sceneSpans(project.scenes);
  // Each scene as the person made it, drawn small, on its clip (D-166).
  const stills = useSceneStills(project);
  const [ratioW, ratioH] = ASPECT_RATIO[project.aspect];

  const [playing, setPlaying] = useState(clock.playing);
  const shownPlaying = useRef(clock.playing);
  const playheadLine = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLSpanElement>(null);

  /*
   * The clock is a plain mutable object so the artboard can redraw without
   * re-rendering React sixty times a second (see PreviewClock). The playhead,
   * the readout and the slider's value follow it frame by frame by being
   * written straight to the page (D-112) — re-rendering this whole panel, every
   * clip in it, twelve times a second made the playhead step and cost frames
   * the picture needed. Only the play/pause label is state.
   */
  const setPlayhead = useEditor((s) => s.setPlayhead);
  useClockFrames(clock, (timeMs, isPlaying) => {
    if (playheadLine.current) playheadLine.current.style.left = `${msToPct(timeMs, durationMs)}%`;
    laneRef.current?.setAttribute('aria-valuenow', String(Math.round(timeMs)));
    const text = readout.current;
    if (text) {
      // Said plainly, so a held last frame does not read as a stall.
      const past = timeMs > videoMs;
      text.textContent = `${formatSeconds(timeMs)} / ${formatSeconds(videoMs)}${past ? ' past end' : ''}`;
      text.style.color = past ? 'var(--c-ink-faint)' : 'var(--c-ink-muted)';
    }
    if (isPlaying !== shownPlaying.current) {
      shownPlaying.current = isPlaying;
      setPlaying(isPlaying);
    }
  });

  const laneRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  /**
   * The most the panel may take, set by dragging its top edge, or null for
   * the usual share of the window. Under it the panel is as tall as its rows
   * and no taller (D-153).
   */
  const [cap, setCap] = useState<number | null>(readHeight);
  const resizeFrom = useRef<{ y: number; height: number } | null>(null);
  const [heldHeight, setHeldHeight] = useState<number | null>(null);
  useEffect(() => {
    if (heldHeight === null) return;
    const release = (): void => { setHeldHeight(null); };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  }, [heldHeight]);
  /**
      * A press on a clip is a drag *or* a click, and which one it was is only
      * known when it ends. So the press records where it started and whether
      * the clip was already selected, and the release decides (D-087).
      */
  const dragRef = useRef<(ClipDrag & {
    downX: number;
    downY: number;
    moved: boolean;
    wasSelected: boolean;
    /** The layer it started on, to go back to if it is dropped on top of something (D-103). */
    originalTrack: number;
    track: number;
  }) | null>(null);
  /** The overlay rows, for working out which layer a drag is over. */
  const rowsRef = useRef<HTMLDivElement>(null);
  /** A finger held on a clip opens its menu (D-104). */
  const longPress = useRef(new LongPress());
  const sceneLongPress = useRef(new LongPress());

  /**
   * The lane's pixel width, measured rather than read from the ref during
   * render: the ruler's tick spacing depends on it, and a value read mid-render
   * is a frame stale on every resize.
   */
  const [laneWidth, setLaneWidth] = useState(800);
  useEffect(() => {
    const lane = laneRef.current;
    if (!lane) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setLaneWidth(Math.max(1, entry.contentRect.width));
    });
    observer.observe(lane);
    return () => { observer.disconnect(); };
  }, []);

  const laneMs = useCallback((clientX: number): number => {
    const lane = laneRef.current;
    if (!lane) return 0;
    const box = lane.getBoundingClientRect();
    return pxToMs(clientX - box.left, box.width, durationMs);
  }, [durationMs]);

  // Scenes rearranged by dragging (D-130).
  const reorder = useSceneReorder({
    spans,
    msAt: laneMs,
    onLift: () => { sceneLongPress.current.cancel(); },
    onMove: (from, to) => {
      useEditor.getState().dispatch(actions.moveScene(from, to));
      selectSceneClip(to);
    },
  });

  // ── Scrubbing ─────────────────────────────────────────────────────────────

  const scrubTo = useCallback((clientX: number): void => {
    clock.seek(laneMs(clientX));
    /*
     * Published straight away, not left to the 20Hz sampler.
     *
     * A scrub is a deliberate move to an exact moment, and everything that
     * acts on the playhead — where a keyframe gets written, whether a music
     * clip can be split — would otherwise be working from where the playhead
     * was up to fifty milliseconds ago. For keyframes that is inside the
     * tolerance that decides whether two of them are the same one, so a drag
     * immediately after a scrub could land on the wrong keyframe entirely.
     */
    setPlayhead(clock.timeMs);
  }, [clock, laneMs, setPlayhead]);

  /**
   * Scrubbing from the lane background.
   *
   * Separate from the ruler's handlers only because the ruler captures the
   * pointer for a continuous drag; here a press is a jump and a drag scrubs,
   * which is what a click on a track is for.
   */
  const seekTo = useCallback((projectMs: number): void => {
    clock.pause();
    clock.seek(projectMs);
    setPlayhead(clock.timeMs);
  }, [clock, setPlayhead]);

  const onLaneDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    // Only the background. A press that started on a clip has already been
    // stopped, and one on a control inside a lane is not a scrub either.
    if (event.target !== event.currentTarget && !(event.target as HTMLElement).dataset['lane']) {
      return;
    }
    // Clicking a layer's empty space chooses that layer for the next element
    // added (D-103) — as well as moving the playhead, like any other click.
    const row = (event.target as HTMLElement).dataset['trackRow'];
    if (row !== undefined) setTargetTrack(Number(row));
    capturePointer(event.currentTarget, event.pointerId);
    scrubTo(event.clientX);
  };

  const onLaneMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.buttons === 0) return;
    if (event.target !== event.currentTarget && !(event.target as HTMLElement).dataset['lane']) {
      return;
    }
    scrubTo(event.clientX);
  };

  const onRulerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    capturePointer(event.currentTarget, event.pointerId);
    scrubTo(event.clientX);
  };

  const onRulerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.buttons === 0) return;
    scrubTo(event.clientX);
  };

  // ── Overlay clip dragging ────────────────────────────────────────────────

  const beginClipDrag = (
    event: React.PointerEvent<HTMLElement>,
    overlay: Overlay,
    mode: ClipDrag['mode'],
  ): void => {
    if (event.button === 2) return; // A right-click opens the menu; it is not a drag.
    event.stopPropagation();
    capturePointer(event.currentTarget, event.pointerId);
    const wasSelected = selectedOverlay === overlay.id;
    selectOverlay(overlay.id);
    holdStill();
    dragRef.current = {
      mode,
      id: overlay.id,
      startMs: overlay.startMs,
      endMs: overlay.endMs,
      pointerMs: laneMs(event.clientX),
      downX: event.clientX,
      downY: event.clientY,
      moved: false,
      wasSelected,
      originalTrack: overlay.track,
      track: overlay.track,
    };
    longPress.current.start(event, (x, y) => {
      dragRef.current = null;
      openOverlayMenu(overlay, x, y);
    });
  };

  /** The layer under the pointer, counting the empty one at the bottom as a new layer. */
  const rowAt = (clientY: number, fallback: number): number => {
    const rows = rowsRef.current;
    if (!rows) return fallback;
    const box = rows.getBoundingClientRect();
    const count = rowCount(project.overlays);
    const row = Math.floor((clientY - box.top) / ROW_PX);
    return Math.max(0, Math.min(row, count - 1, MAX_TRACKS - 1));
  };

  const onClipMove = (event: React.PointerEvent<HTMLElement>): void => {
    longPress.current.move(event);
    const drag = dragRef.current;
    if (!drag || event.buttons === 0) return;
    // A few pixels of jitter between press and release is a click, not a drag.
    if (Math.abs(event.clientX - drag.downX) > CLICK_SLOP_PX || Math.abs(event.clientY - drag.downY) > ROW_PX / 2) {
      drag.moved = true;
    }

    const next = dragResult(drag, laneMs(event.clientX), { durationMs, minLengthMs: MIN_OVERLAY_MS });
    // ⌥ suspends snapping, which is the convention everywhere else and the only
    // way to place a clip on an exact frame.
    const free = event.altKey;
    // Only a move changes layer; trimming an end never should.
    drag.track = drag.mode === 'move' ? rowAt(event.clientY, drag.track) : drag.track;
    dispatch(actions.moveOverlayClip(
      drag.id,
      snap(next.startMs, SNAP_MS, free),
      snap(next.endMs, SNAP_MS, free),
      drag.track,
    ));
  };

  const endClipDrag = (): void => {
    longPress.current.cancel();
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;

    /*
     * Clicking a clip that was already selected moves the playhead there.
     *
     * The first click is for choosing the thing; a second says "and take me to
     * this moment in it". Reported as the missing half of selection: "when I
     * click an element on the timeline, the playhead does not move to that
     * click location… I keep looking for ways to bring the playhead to current
     * location" (D-087).
     */
    if (drag.mode === 'move' && !drag.moved && drag.wasSelected) {
      seekTo(laneMs(drag.downX));
      return;
    }
    if (drag.moved) {
      // Off anything it landed on, and with any emptied layer closed up — as
      // part of the same undo step as the drag itself.
      const before = useEditor.getState().project.overlays.find((o) => o.id === drag.id)?.track;
      dispatch(actions.settleOverlay(drag.id, drag.originalTrack));
      const after = useEditor.getState().project.overlays.find((o) => o.id === drag.id)?.track;
      if (before !== undefined && after !== undefined && after !== before) {
        showToast(`No room on L${before + 1} there, so it went on L${after + 1}.`);
      }
    }
    // One undo step for the whole drag, not one per pointermove.
    endInteraction();
  };

  const openOverlayMenu = (overlay: Overlay, x: number, y: number): void => {
    selectOverlay(overlay.id);
    holdStill();
    openMenu({
      x,
      y,
      title: labelFor(overlay),
      items: overlayMenu(overlay, seekTo, Math.max(overlay.startMs, Math.min(laneMs(x), overlay.endMs - 1))),
    });
  };

  const openSceneMenu = (index: number, x: number, y: number): void => {
    selectSceneClip(index);
    holdStill();
    const name = project.scenes[index] ? designName(project.scenes[index].templateId) : 'Scene';
    openMenu({ x, y, title: `Scene ${index + 1} · ${name}`, items: sceneMenu(index, seekTo, laneMs(x), openScenePicker) });
  };

  // ── Effects (D-100, D-106), in the Layers group's gaps (D-162) ───────────

  const fx = useMemo(() => {
    const all = laneEffects(project, spans, durationMs);
    const packed = packEffectLanes(project.overlays, all.map((e) => ({ id: e.clip.id, startMs: e.startMs, endMs: e.endMs })));
    return { all, laneOf: packed.laneOf, lanes: packed.lanes };
  }, [project, spans, durationMs]);

  // ── The rows in use, and collapsing (D-153) ──────────────────────────────

  const used = useMemo(() => timelineRows(project, fx.lanes), [project, fx.lanes]);
  // The audio as it plays: music and library sounds in one group (D-156, D-162),
  // and voice-overs on a row of their own (D-240).
  const resolved = useMemo(() => resolvedAudio(project), [project]);
  const audio = useMemo(() => resolved.filter((clip) => !isVoiceClip(clip)), [resolved]);
  const voice = useMemo(() => resolved.filter(isVoiceClip), [resolved]);
  // The selected layer, and whether it moves: its motion is drawn on its clip (D-162).
  const moving = project.overlays.find((o) => o.id === selectedOverlay && (o.poses?.length ?? 0) >= 2) ?? null;
  // The selected template element's motion, drawn on its scene's clip (D-162).
  const slotMoving = selectedSlot !== null
    && (project.scenes[selectedScene]?.inputs.slotTransforms[selectedSlot]?.poses?.length ?? 0) >= 2;
  const { folded, setFolded, reveal } = useTimelineFold(!embedded);
  /*
   * Something new on the timeline opens it, for this visit: what was just
   * added is part of the work now, and collapsed it would look as if nothing
   * had happened. Another project opening is not something added.
   */
  const seen = useRef({ projectId: project.id, rows: used });
  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = { projectId: project.id, rows: used };
    if (before.projectId === project.id && newRowKinds(before.rows, used)) reveal();
  }, [project.id, used, reveal]);
  // The layer chosen for new elements (D-103) goes with the last layer, or
  // the next element would open on an empty layer high above nothing.
  useEffect(() => {
    if (used.layerRows === 0 && targetTrack !== null) setTargetTrack(null);
  }, [used.layerRows, targetTrack, setTargetTrack]);

  const tick = tickIntervalMs(durationMs, laneWidth);
  const ticks: number[] = [];
  for (let t = 0; t <= durationMs; t += tick) ticks.push(t);

  return (
    <div
      ref={panelRef}
      className="relative flex shrink-0 flex-col border-t border-edge bg-panel"
      /*
       * As tall as its rows (D-106), and no taller (D-153): a row that goes
       * gives its height back to the picture, where it used to stay behind as
       * spare room in the timeline. Up to a little under half the window, or
       * the height its top edge was dragged to; past that the rows scroll.
       */
      style={
        embedded ? undefined
        : heldHeight !== null ? { height: heldHeight }
        : { maxHeight: cap ?? MAX_PANEL }
      }
      aria-label="Timeline"
      data-collapsed={folded ? 'true' : undefined}
      /*
       * Held still while anything is being pressed or dragged in it: moving a
       * clip into the spare row adds a row, which would grow the panel and
       * move everything under the pointer half way through the gesture. Not
       * for the top edge, whose whole point is to change the height.
       */
      onPointerDownCapture={(e) => {
        if (embedded || (e.target as HTMLElement).closest('[data-timeline-resize]')) return;
        setHeldHeight(panelRef.current?.getBoundingClientRect().height ?? null);
      }}
    >
      {!embedded && <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize panel"
        title="Drag to resize, or right down to collapse · double-click to fit the rows"
        data-timeline-resize
        onPointerDown={(e) => {
          capturePointer(e.currentTarget, e.pointerId);
          resizeFrom.current = { y: e.clientY, height: panelRef.current?.getBoundingClientRect().height ?? MIN_CAP_PX };
        }}
        onPointerMove={(e) => {
          const from = resizeFrom.current;
          if (!from || e.buttons === 0) return;
          const next = from.height - (e.clientY - from.y);
          // Dragged right down it collapses, and dragged back up it opens.
          if (next < COLLAPSE_BELOW_PX) {
            if (!folded) setFolded(true);
            return;
          }
          if (next < MIN_CAP_PX) return;
          if (folded) setFolded(false);
          setCap(Math.round(Math.min(window.innerHeight * 0.8, next)));
        }}
        onPointerUp={() => {
          resizeFrom.current = null;
          rememberHeight(cap);
        }}
        onDoubleClick={() => { setCap(null); rememberHeight(null); }}
        className="absolute inset-x-0 -top-1 z-20 h-2 cursor-ns-resize hover:bg-[color-mix(in_srgb,var(--c-accent)_30%,transparent)]"
      />}
      {/* Transport, everything that can be added (D-153) and the collapse. The
          add bar scrolls sideways rather than pushing the page wider, and the
          header's own words give way to it where the column is narrow. */}
      <div className={`@container flex shrink-0 items-center gap-2 border-b border-edge px-3 py-1.5 ${embedded ? 'flex-wrap' : ''}`}>
        <PlayButton playing={playing} onToggle={() => { if (clock.playing) clock.pause(); else clock.play(); }} />

        <span ref={readout} className="tabular w-24 shrink-0 truncate whitespace-nowrap text-[11px] text-ink-muted" />

        {/* The whole film's pace, one tap from Play (D-183); in the phone's sheet the transport has it. */}
        {!embedded && <PaceButton />}

        {/* In the phone's sheet, a line of its own, without the designs: the toolbar has those. */}
        {/* Nothing to add to a team design this person cannot change (D-203). */}
        <div
          className={`flex min-w-0 ${embedded ? 'basis-full' : 'flex-1'} ${viewOnly ? VIEW_ONLY_DIM : ''}`}
          {...inertWhen(viewOnly)}
          data-edit-actions
        >
          <AddBar className="flex-1" lead={!embedded} />
        </div>

        <span data-timeline-summary className="ml-auto hidden shrink-0 text-[10px] text-ink-faint @6xl:inline">
          {project.scenes.length} scenes · {project.overlays.length} overlays
          {overhang && ` · music runs ${formatSeconds(durationMs - videoMs)} past the end`}
        </span>

        {!embedded && (
          <button
            type="button"
            data-timeline-fold
            aria-expanded={!folded}
            // Not "… the timeline": the panel's own label is Timeline, and one name is one thing.
            aria-label={folded ? 'Expand' : 'Collapse'}
            title={folded
              ? 'Expand: show every row in use'
              : 'Collapse to the scenes, so the picture has more room'}
            onClick={() => { setFolded(!folded); }}
            className="ml-auto flex shrink-0 items-center gap-1 rounded-md border border-edge px-1.5 py-1 text-[11px] text-ink-muted hover:bg-panel-alt @6xl:ml-0"
          >
            <Icon name={folded ? 'up' : 'down'} size={14} />
            <span className="hidden @3xl:inline">{folded ? 'Expand' : 'Collapse'}</span>
          </button>
        )}
      </div>

      {/*
        * Tracks: one row per lane, its label and its content side by side.
        *
        * The labels used to be a separate column of fixed-height boxes beside
        * a column of lanes, and the two had drifted — the ruler was 20px and
        * its label 28px, so every row below sat 8px off its name. In one row
        * they cannot disagree, and a lane that grows takes its label with it.
        */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          className="relative"
          /*
           * Clicking anywhere on the timeline moves the playhead.
           *
           * Clips stop the event themselves, so dragging a scene, a layer or
           * the music still does what it did; this only catches the empty
           * space of a lane. Labels are not lanes and do not scrub.
           */
          onPointerDown={onLaneDown}
          onPointerMove={onLaneMove}
        >
          {/* Ruler, which is also the scrub surface. */}
          <Row name="time" label="Time" height={20} lane={false}>
            <div
              ref={laneRef}
              // Clipped, so the last second's label cannot push the panel sideways.
              className="relative h-full cursor-ew-resize overflow-hidden"
              onPointerDown={onRulerDown}
              onPointerMove={onRulerMove}
              role="slider"
              tabIndex={0}
              aria-label="Scrub"
              aria-valuemin={0}
              /*
               * The lane's length, because the playhead now reaches all of it.
               *
               * It used to report the video's, which was honest at the time —
               * the transport was clamped to the video and promising more would
               * have been a lie. Now the transport spans the lane so that
               * overhanging music can actually be auditioned, and this follows.
               */
              aria-valuemax={Math.round(durationMs)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                clock.seek(clock.timeMs + (e.key === 'ArrowRight' ? 100 : -100));
              }}
            >
              {ticks.map((t) => (
                <span
                  key={t}
                  className="tabular absolute top-0 border-l border-edge pl-1 text-[9px] leading-5 text-ink-faint"
                  style={{ left: `${msToPct(t, durationMs)}%` }}
                >
                  {formatSeconds(t)}
                </span>
              ))}
            </div>
          </Row>

          {/*
            * Scene track. Clip widths come from the spans, so a transition
            * overlap is visible as two clips that touch rather than a gap.
            *
            * What the scene bar under the add bar did is on the clip now
            * (D-162): its menu — right-click, hold, or the "⋯" on the selected
            * one — changes the design, the length and the transition,
            * duplicates, moves and deletes; ⌘D, ⌥← ⌥→ and Delete do the same
            * from the keyboard. + Scene is in the row of actions, collapsed or
            * not, so the label no longer carries one.
            *
            * A selected template element that moves shows its motion here, on
            * its scene's clip, rather than on a Motion row: the row is taller
            * by the bar while it shows.
            */}
          <Row name="scenes" label="Scenes" height={slotMoving ? 48 : 36}>
            {spans.map((span) => {
              const active = span.index === selectedScene && selectedOverlay === null && selectedEffect === null;
              const name = designName(span.scene.templateId);
              const moves = sceneMoves(span.scene);
              const dragged = reorder.drag?.from === span.index;
              const box: React.CSSProperties = {
                top: 4,
                height: 28,
                left: `${msToPct(span.startMs, durationMs)}%`,
                width: `${msToPct(span.endMs, durationMs) - msToPct(span.startMs, durationMs)}%`,
                // Lifted while dragged (D-130): it follows the pointer, over the others.
                ...(dragged && reorder.drag ? { transform: `translateX(${reorder.drag.dx}px)`, zIndex: 10 } : {}),
              };
              return (
                <Fragment key={span.scene.id}>
                <div
                  role="button"
                  tabIndex={0}
                  // Its name and number; the "⋯" beside it names itself (D-172).
                  aria-label={`${span.index + 1}. ${name}`}
                  data-scene-clip={span.index}
                  onClick={(e) => {
                    if (sceneLongPress.current.fired || reorder.wasDrag()) return;
                    // The scene, at the moment clicked (D-166): picking it
                    // stops the preview (D-110), then the playhead goes to
                    // the point clicked inside it, so that exact moment can
                    // be seen and edited. The scene is now the thing Delete
                    // would remove (D-104).
                    holdStill();
                    seekTo(laneMs(e.clientX));
                    selectSceneClip(span.index);
                  }}
                  onContextMenu={(e) => { e.preventDefault(); openSceneMenu(span.index, e.clientX, e.clientY); }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectSceneClip(span.index); holdStill(); }
                    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                      e.preventDefault();
                      const box = e.currentTarget.getBoundingClientRect();
                      openSceneMenu(span.index, box.left, box.bottom);
                    }
                  }}
                  onPointerDown={(e) => {
                    sceneLongPress.current.start(e, (x, y) => { openSceneMenu(span.index, x, y); });
                    reorder.handlers(span.index).onPointerDown(e);
                  }}
                  onPointerMove={(e) => { sceneLongPress.current.move(e); reorder.handlers(span.index).onPointerMove(e); }}
                  onPointerUp={(e) => { sceneLongPress.current.cancel(); reorder.handlers(span.index).onPointerUp(e); }}
                  onPointerCancel={() => { sceneLongPress.current.cancel(); reorder.handlers(span.index).onPointerCancel(); }}
                  aria-pressed={active}
                  title={`${name} · ${formatSeconds(span.endMs - span.startMs)}${moves ? ' · something in it moves' : ''} — drag to rearrange, right-click for more`}
                  className="absolute cursor-pointer select-none overflow-hidden rounded-md border px-1.5 text-left text-[10px] transition-colors"
                  style={{
                    ...box,
                    ...(dragged ? { opacity: 0.9, cursor: 'grabbing', boxShadow: 'var(--shadow-lg)' } : {}),
                    borderColor: active ? 'var(--c-accent)' : 'var(--c-edge-strong)',
                    background: active ? 'var(--c-accent-soft)' : 'var(--c-panel-alt)',
                    color: active ? 'var(--c-accent)' : 'var(--c-ink-muted)',
                    fontWeight: active ? 600 : 400,
                    ...(dragged ? {} : { boxShadow: active && sceneClipSelected ? '0 0 0 1px var(--c-accent)' : 'none' }),
                    transitionDuration: 'var(--t-fast)',
                    WebkitTouchCallout: 'none',
                  }}
                >
                  <span className={`flex items-center gap-1 truncate leading-[26px] ${active ? 'pr-6' : ''}`}>
                    {/*
                      * The scene's own picture (D-166); the design's poster until it is drawn.
                      * Never narrower than a 16:9 one (D-170): a tall video's picture at its
                      * own shape was 11px wide, too thin to tell one scene from another, so it
                      * shows the middle of the picture, where designs keep their words.
                      */}
                    <span
                      aria-hidden
                      data-scene-still={stills.has(span.scene.id) ? 'own' : 'poster'}
                      className="shrink-0 rounded-sm bg-cover bg-center"
                      style={{
                        height: STILL_H,
                        width: Math.max(STILL_MIN_W, Math.round((STILL_H * ratioW) / ratioH)),
                        backgroundColor: 'var(--c-edge)',
                        backgroundImage: `url("${stills.get(span.scene.id) ?? posterUrl(span.scene.templateId)}")`,
                      }}
                    />
                    <span className="truncate">{span.index + 1}. {name}</span>
                    {/* Something in this scene moves: select it to see when (D-162). */}
                    {moves && <span aria-hidden data-scene-moves className="shrink-0 opacity-70"><Icon name="motion" size={11} /></span>}
                  </span>
                  {span.transitionIn && span.transitionIn.kind !== 'cut' && (
                    <span
                      className="pointer-events-none absolute inset-y-0 left-0 border-l-2 border-dashed"
                      style={{
                        width: `${((span.transitionEndMs - span.transitionStartMs) / Math.max(1, span.endMs - span.startMs)) * 100}%`,
                        borderColor: 'var(--c-accent)',
                        background: 'color-mix(in srgb, var(--c-accent) 12%, transparent)',
                      }}
                    />
                  )}
                </div>
                {active && (
                  <ClipMore
                    box={box}
                    color="var(--c-accent)"
                    label={`More for scene ${span.index + 1}`}
                    onOpen={(x, y) => { openSceneMenu(span.index, x, y); }}
                  />
                )}
                </Fragment>
              );
            })}
            {slotMoving && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-4" data-lane="true" data-slot-motion>
                <div className="pointer-events-auto">
                  <SlotMotionBar slotKey={selectedSlot} spans={spans} durationMs={durationMs} onSeek={seekTo} fill />
                </div>
              </div>
            )}
            {reorder.drag && reorder.drag.to !== reorder.drag.from && (
              <span
                aria-hidden
                data-scene-drop
                className="pointer-events-none absolute inset-y-0 z-20 w-1 -translate-x-1/2 rounded-full"
                style={{ left: `${msToPct(reorder.drag.markerMs, durationMs)}%`, background: 'var(--c-accent)' }}
              />
            )}
          </Row>

          {/*
            * The Layers group (D-162): overlay layers, L1 first (§6.4 draws
            * them in this order: L1 at the back), and the effects in the gaps
            * between their clips — an effect is drawn over the whole frame, so
            * it has no layer of its own and sits wherever there is room
            * (`packEffectLanes`), dashed when it belongs to a scene. A lane
            * past the layers appears only when an effect has nowhere else to
            * go. The rows are lanes to click; the clips sit in one layer over
            * them and move between rows by position — never by being rebuilt
            * inside another row, which lost hold of the pointer mid-drag.
            */}
          {!folded && used.lanes > 0 && <div ref={rowsRef} className="relative">
            {Array.from({ length: used.lanes }, (_, row) => (
              row < used.layerRows ? (
                /* Pressing a layer's empty stretch also makes it the layer new
                   elements go on (D-103). */
                <Row
                  key={row}
                  name="layers"
                  height={ROW_PX}
                  labelNode={
                    <TrackGutter
                      track={row}
                      target={targetTrack === row}
                      empty={row >= used.layerRows - 1 && !project.overlays.some((o) => o.track === row)}
                      onChoose={() => { setTargetTrack(targetTrack === row ? null : row); }}
                    />
                  }
                  laneProps={{
                    'data-track-row': row,
                    style: targetTrack === row ? { background: 'color-mix(in srgb, var(--c-accent) 6%, transparent)' } : undefined,
                  }}
                >
                  {null}
                </Row>
              ) : (
                <Row
                  key={row}
                  name="layers"
                  label={row === used.layerRows ? 'Effects' : ''}
                  title="Effects with no room beside the layers — on the timeline (solid) and on scenes (dashed)"
                  height={ROW_PX}
                  laneProps={{ 'data-fx-lane': row }}
                >
                  {null}
                </Row>
              )
            ))}
            <div className="pointer-events-none absolute inset-y-0 right-0" style={{ left: LABEL_PX }} data-lane="true">
              {project.overlays.map((overlay) => {
                    const active = overlay.id === selectedOverlay;
                    const box: React.CSSProperties = {
                      top: overlay.track * ROW_PX + 4,
                      height: ROW_PX - 9,
                      left: `${msToPct(overlay.startMs, durationMs)}%`,
                      width: `${Math.max(1.2, msToPct(overlay.endMs, durationMs) - msToPct(overlay.startMs, durationMs))}%`,
                    };
                    const color = active ? 'var(--c-accent)' : 'var(--c-ink-muted)';
                    return (
                      <Fragment key={overlay.id}>
                      <div
                        role="button"
                        tabIndex={0}
                        aria-pressed={active}
                        aria-label={`${labelFor(overlay)}, layer ${overlay.track + 1}`}
                        title={`${labelFor(overlay)} · L${overlay.track + 1} · drag across to move, up or down to change layer, right-click for more`}
                        data-overlay-clip={overlay.id}
                        onPointerDown={(e) => { beginClipDrag(e, overlay, 'move'); }}
                        onPointerMove={onClipMove}
                        onPointerUp={endClipDrag}
                        onPointerCancel={endClipDrag}
                        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); openOverlayMenu(overlay, e.clientX, e.clientY); }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') selectOverlay(overlay.id);
                          if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                            e.preventDefault();
                            const box = e.currentTarget.getBoundingClientRect();
                            openOverlayMenu(overlay, box.left, box.bottom);
                          }
                        }}
                        data-track={overlay.track}
                        data-moves={(overlay.poses?.length ?? 0) >= 2 ? '' : undefined}
                        className={`pointer-events-auto absolute cursor-grab touch-none select-none overflow-hidden rounded-sm border text-[10px] ${moving?.id === overlay.id ? 'leading-[12px]' : 'leading-[18px]'}`}
                        style={{
                          ...box,
                          borderColor: active ? 'var(--c-accent)' : 'var(--c-edge-strong)',
                          background: active ? 'var(--c-accent-soft)' : 'var(--c-panel-alt)',
                          color,
                          WebkitTouchCallout: 'none',
                        }}
                      >
                        <TrimHandle side="start" onDown={(e) => { beginClipDrag(e, overlay, 'trimStart'); }} onMove={onClipMove} onUp={endClipDrag} />
                        <span className="pointer-events-none block truncate px-3">{labelFor(overlay)}</span>
                        {/* It moves: a line along its foot until it is selected, then the motion bar itself (D-162). */}
                        {(overlay.poses?.length ?? 0) >= 2 && !active && (
                          <span aria-hidden className="pointer-events-none absolute inset-x-3 bottom-0.5 h-0.5 rounded-full" style={{ background: 'var(--c-accent)', opacity: 0.55 }} />
                        )}
                        <TrimHandle side="end" onDown={(e) => { beginClipDrag(e, overlay, 'trimEnd'); }} onMove={onClipMove} onUp={endClipDrag} />
                      </div>
                      {active && (
                        <ClipMore box={box} color={color} label={`More for ${labelFor(overlay)}`} onOpen={(x, y) => { openOverlayMenu(overlay, x, y); }} />
                      )}
                      </Fragment>
                    );
                })}
              {fx.all.map((effect) => (
                <EffectClipView
                  key={effect.clip.id}
                  fx={effect}
                  row={fx.laneOf.get(effect.clip.id) ?? 0}
                  durationMs={durationMs}
                  onSeek={seekTo}
                  showScene
                />
              ))}
            </div>
            {/* The selected layer's motion, on its own clip: the lower half of its row (D-162). */}
            {moving && (
              <div
                className="pointer-events-none absolute right-0 z-20 h-4"
                style={{ left: LABEL_PX, top: moving.track * ROW_PX + 12 }}
                data-lane="true"
                data-overlay-motion={moving.id}
              >
                <div className="pointer-events-auto">
                  <OverlayMotionBar overlay={moving} durationMs={durationMs} onSeek={seekTo} fill />
                </div>
              </div>
            )}
          </div>}

          {/* The Audio group (D-162): §1.2's music and §10's waveform, and the library's sounds (D-156), stacked where they overlap. */}
          {!folded && used.audioRows > 0 && <Row name="audio" label="Audio" height={audioRowsHeight(audio)}>
            <MusicTrack
              clips={audio}
              durationMs={durationMs}
              videoMs={videoMs}
              laneWidth={laneWidth}
              onSeek={seekTo}
            />
          </Row>}

          {!folded && used.voiceRows > 0 && <Row name="voice" label="Voice" height={audioRowsHeight(voice)}>
            <MusicTrack
              clips={voice}
              durationMs={durationMs}
              videoMs={videoMs}
              laneWidth={laneWidth}
              onSeek={seekTo}
            />
          </Row>}

          {/* Over the lanes only, never the labels. */}
          <div className="pointer-events-none absolute inset-y-0 right-0" style={{ left: LABEL_PX }}>
            {/*
              * Everything past the end of the video, dimmed: D-053 cuts the
              * exported mix to the video's length, and this makes it visible.
              */}
            {overhang && (
              <div
                className="pointer-events-none absolute inset-y-0"
                style={{
                  left: `${msToPct(videoMs, durationMs)}%`,
                  right: 0,
                  background: 'color-mix(in srgb, var(--c-stage) 55%, transparent)',
                  borderLeft: '1px dashed var(--c-edge-strong)',
                }}
                aria-hidden
              />
            )}

            {/* Playhead, over every row. */}
            <div
              ref={playheadLine}
              data-playhead
              className="pointer-events-none absolute inset-y-0 left-0 w-px"
              style={{ background: 'var(--c-accent)' }}
              aria-hidden
            />
          </div>
        </div>
      </div>
      {scenePicker !== null && <ScenePicker mode={scenePicker} onClose={() => { openScenePicker(null); }} />}
    </div>
  );
}

/**
 * The most the timeline's top edge was dragged to (D-153). It used to be the
 * panel's height; stored heights from then read as caps, which is harmless.
 */
const HEIGHT_KEY = 'ms.timelineHeight';
/** The most the panel takes unless its top edge is dragged: the picture comes first. */
const MAX_PANEL = '45vh';
/** The least its top edge can be dragged to while it is open. */
const MIN_CAP_PX = 130;
/** Dragged below this, it collapses. */
const COLLAPSE_BELOW_PX = 110;

/** A per-viewer convenience, like the theme: never document data, never required. */
function readHeight(): number | null {
  try {
    const stored = Number(localStorage.getItem(HEIGHT_KEY));
    return Number.isFinite(stored) && stored >= MIN_CAP_PX ? stored : null;
  } catch {
    return null;
  }
}

function rememberHeight(height: number | null): void {
  try {
    if (height === null) localStorage.removeItem(HEIGHT_KEY);
    else localStorage.setItem(HEIGHT_KEY, String(height));
  } catch {
    // A remembered height is a convenience; failing to store it changes nothing.
  }
}

/** The height of one layer row, which a drag between layers is measured in. */
const ROW_PX = 28;

/** The label column's width — wide enough for the labels to be words. */
const LABEL_PX = 80;

/**
 * One row of the timeline: its label and its lane, the same height by
 * construction. The lane is a time axis (`data-lane`) unless told otherwise,
 * so a press on its empty stretch moves the playhead.
 */
function Row({
  name,
  label,
  labelNode,
  title,
  height,
  lane = true,
  laneProps,
  children,
}: {
  /** Which row it is (`data-row`): time, scenes, layers, audio. */
  name?: string;
  label?: string;
  labelNode?: React.ReactNode;
  title?: string;
  height: number;
  lane?: boolean;
  laneProps?: Record<string, unknown> & { style?: React.CSSProperties | undefined };
  children: React.ReactNode;
}): React.JSX.Element {
  /*
   * A team design this person cannot change (D-203): every row but the time
   * ruler is inert, so its clips can be seen but not moved, opened or
   * deleted; the ruler and the playhead still scrub.
   */
  const viewOnly = useViewOnly() && name !== 'time';
  return (
    <div className="flex border-b border-edge" style={{ height }} data-row={name} {...inertWhen(viewOnly)}>
      <div
        className="flex shrink-0 items-center truncate border-r border-edge text-[10px] uppercase tracking-wide text-ink-faint"
        style={{ width: LABEL_PX, paddingInline: labelNode === undefined ? 8 : 0 }}
        title={title}
      >
        {labelNode ?? label}
      </div>
      <div className="relative min-w-0 flex-1" {...(lane ? { 'data-lane': 'true' } : {})} {...laneProps}>
        {children}
      </div>
    </div>
  );
}

/**
 * A layer's label, which is also how to choose it: new elements go on the
 * chosen layer (D-103). Saying so in the tooltip is what makes it findable.
 */
function TrackGutter({
  track,
  target,
  empty,
  onChoose,
}: {
  track: number;
  target: boolean;
  empty: boolean;
  onChoose: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onChoose}
      aria-pressed={target}
      data-track-label={track}
      title={
        empty
          ? 'An empty layer: drag a clip here to put it in front of everything else.'
          : `Layer ${track + 1}${track === 0 ? ' — at the back' : ''}. Click to add new elements here.`
      }
      className="block h-full w-full truncate px-2 text-left text-[10px] uppercase tracking-wide"
      style={{
        lineHeight: `${ROW_PX - 1}px`,
        color: target ? 'var(--c-accent)' : 'var(--c-ink-faint)',
        background: target ? 'var(--c-accent-soft)' : 'transparent',
        fontWeight: target ? 600 : 400,
      }}
    >
      {`Layer ${track + 1}`}
      {target && <span className="ml-1 normal-case tracking-normal">· adding here</span>}
    </button>
  );
}

function labelFor(overlay: Overlay): string {
  const { content } = overlay;
  if (content.kind === 'text') return content.text || 'Text';
  if (content.kind === 'photo') return 'Photo';
  if (content.kind === 'customMedia') return 'Media';
  // "Star", "Check tick", "1,000" (D-158).
  return elementName(content);
}

/**
 * A scene's design by the name people chose it by — "Float Away", not
 * "pop-float". The id is an internal key and reads as a bug in a timeline.
 */
function designName(templateId: string): string {
  return summaryFor(templateId)?.name ?? templateId;
}

