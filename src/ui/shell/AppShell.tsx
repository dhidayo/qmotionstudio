import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { PreviewClock } from '@/core/time/clock';
import { createRenderRig, disposeRenderRig } from '@/core/render/rig';
import { pendingAdTemplateId, useEditor } from '@/state/store';
import * as documentActions from '@/document/actions';
import { timelineSpanMs } from '@/document/select/timeline';
import { playedAudio } from '@/document/select/videoSound';
import { MediaProvider } from '@/ui/media/MediaProvider';
import { watermarked } from '@/entitlements';
import { ClockProvider } from './ClockProvider';
import { useOverlays } from './overlays';
import type { Layout } from './useLayout';
import type { MediaStore } from '@/media/store';
import { loadSamples, sampleNamesIn, type SampleName } from '@/media/samples';
import { loadSounds, soundIdsIn } from '@/media/sounds';
import { loadTemplate, peekTemplate } from '@/templates/registry';
import { artGroupLoaded, artMisses } from '@/core/art/load';
import { DEMO_TEMPLATE_ID, PLACEHOLDER_TEMPLATE_ID } from '@/document/defaults';
import { renderParams } from '@/dev/renderParams';
import { useKeyboard } from '@/ui/hooks/useKeyboard';
import { useAudioPlayback } from '@/ui/audio/useAudioPlayback';
import { useAutosave } from '@/ui/persist/useAutosave';
import { useRestore } from '@/ui/persist/useRestore';
import { WelcomeBackDialog } from '@/ui/persist/WelcomeBack';
import { ImageModeConfirm } from './ImageModeConfirm';
import { Toast } from './Toast';
import { saveAndReload } from './reload';
import { designFailureMessage, isChunkLoadError } from './failures';
import { QuickStart } from '@/ui/onboarding/QuickStart';
import { markRestoreReady } from '@/ui/onboarding/purposeState';
import { ContextMenu } from './ContextMenu';
import { SoundPicker } from '@/ui/audio/SoundPicker';
import { VoiceOverRecorder } from '@/ui/audio/VoiceOverRecorder';
import { useVoiceOver } from '@/ui/audio/voiceOver';
import { useHearDesignWhileRecording } from '@/ui/audio/headphones';
import { heardDuringTake } from '@/core/audio/takeMix';
import { BrandKitMedia } from '@/ui/brand/useBrandKits';
import { PhotoInputs } from '@/ui/editing/useAddYourPhotos';
import { SceneTip } from '@/ui/onboarding/SceneTip';
import { prefersReducedMotion } from '@/ui/shell/reducedMotion';
import { TrialReminder } from '@/ui/plans/TrialReminder';
import { setTrialStatus } from '@/plans/trialNotice';
import { usePlayOnce } from './usePlayOnce';
import { PHONE_LAYOUT, WIDE_LAYOUT } from './layouts';
import {
  EFFECT_PICKER, ELEMENT_PICKER, EXPORT_DIALOG, LazyWindow, PHOTO_PICKER, PROJECTS_DIALOG, SHORTCUTS, BRAND_KITS,
} from './parts';
import { prefetchLikelyParts } from './prefetch';
import { startCloudSync } from '@/cloud/sync';
import { VersionHistoryHost } from '@/ui/cloud/VersionHistory';
import { TeamDesignsHost } from '@/ui/team/TeamDesignsHost';
import { StudioInboxWindow } from './StudioInboxWindow';
import { InDesignProvider } from '@/ui/editing/InDesignProvider';
import { PendingAttachment } from '@/ui/editing/PendingAttachment';
import { StudioSwitcher } from '@/ui/projects/StudioSwitcher';
import { AiDesignHost } from '@/ai/AiDesignHost';
import { SubtitlesHost } from '@/subtitles/SubtitlesHost';

/*
 * Opened rarely and heavy — the export pipeline, the project list — so they
 * load when first opened rather than with the editor (D-112). So do the
 * pickers, and each device's layout is a chunk of its own (D-173,
 * ./parts.tsx, ./layouts.ts).
 */
export function AppShell({ media, layout }: { media: MediaStore; layout: Layout }): React.JSX.Element {
  const project = useEditor((s) => s.project);

  /*
   * Studio calm (D-176): "the work area shouldn't be distracting". While the
   * studio is open, <html> carries data-surface="studio", which re-points the
   * palette to near-neutral chrome, a true-grey stage and an accent spent only
   * on Export, Play and focus (tokens.css). On <html> rather than a wrapper so the
   * menus, dialogs and notices portalled to <body> follow it; before paint,
   * so the studio never shows a frame in the landing page's colours.
   */
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset['surface'] = 'studio';
    return () => { delete root.dataset['surface']; };
  }, []);

  /*
   * Windows, sheets and menus arrive with a little motion (D-179) — but not on
   * the studio's first paint: Welcome back, or a window open as the studio
   * comes back, is simply there. `data-motion` turns the arrivals on once the
   * studio has drawn (index.css); the frame after next, so the first one is
   * on screen.
   */
  useEffect(() => {
    const root = document.documentElement;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => { root.dataset['motion'] = 'on'; });
    });
    return () => { cancelAnimationFrame(frame); delete root.dataset['motion']; };
  }, []);

  /*
   * The playhead travels the whole lane, not just the video.
   *
   * Music routinely outlasts the piece it scores, and deciding where to cut it
   * means being able to hear the part you are cutting. Confining the transport
   * to the video made every second of overhang unreachable — visible on the
   * timeline, editable by slider, and impossible to listen to.
   *
   * `videoMs` is still what renders and exports; only the transport is longer.
   * With no audio the two are identical, so nothing changes for Showcase or
   * for a silent project.
   */
  const duration = timelineSpanMs(project);

  // One media store (made by App, so the top bar's menu can save it into a
  // project file — D-141), rig and clock for the preview. The export path
  // creates its own set, which is the whole point of D-001 — the two never
  // share scratch space.
  // Created empty on purpose: duration is owned by the effect below, so the
  // clock never needs rebuilding when the document's length changes.
  const clock = useMemo(() => new PreviewClock(0), []);
  /*
   * §12's watermark, on the preview as well as on the export.
   *
   * Showing it only at export would be a nasty surprise at exactly the wrong
   * moment. The rig asks the entitlements module each frame rather than being
   * handed a value, so the rig is built once and still follows a tier change
   * immediately — rebuilding it would throw away every cache over a toggle.
   */
  const rig = useMemo(
    () =>
      createRenderRig(media, () => {
        /*
         * Not on a capture or a fixture.
         *
         * `?thumb=` is the thumbnail job photographing a template for the
         * library, and `?scene=` is a render-core fixture. Neither is a
         * document somebody is making, so neither should carry a mark that
         * says a free user made it — a watermarked template thumbnail would
         * be advertising the limitation rather than the template.
         */
        const params = renderParams();
        if (params.thumbShortEdge !== null || params.scene !== null) return false;
        return watermarked();
      }, prefersReducedMotion),
    [media],
  );

  useEffect(() => { clock.setDuration(duration); }, [clock, duration]);
  // Image plays once and rests on its picture; Video loops (D-155).
  usePlayOnce(clock, project);

  /*
   * The export window, the pickers and the panels are fetched once the
   * editor has settled, so pressing Export or + Add opens at once rather than
   * after a download (D-112, D-173). For the layout the editor opened in.
   */
  const [firstLayout] = useState(layout);
  useEffect(() => prefetchLikelyParts(firstLayout), [firstLayout]);

  /*
   * Publish the playhead, wherever the transport happens to be.
   *
   * This used to live in the Timeline, which only exists in Motion Ads — so in
   * Showcase the published playhead never moved off zero, and everything that
   * reads it was quietly wrong: a keyframe added at four seconds was recorded
   * at zero, and the canvas believed nothing had moved. The playhead is a
   * property of the application, not of one panel that happens to draw it.
   *
   * Every frame, not on a timer.
   *
   * It was 20Hz, on the reasoning that this only feeds chrome that displays the
   * time — which was true until the selection box started following a moving
   * element. The artboard draws that element at 60fps and the outline round it
   * was being placed 20 times a second, so during playback the picture moved
   * smoothly and its outline stepped along behind it. Reported exactly that
   * way: "the image moved fast and the outline moves slowly".
   *
   * Published only when it has actually changed, so a paused editor does no
   * work at all and nothing re-renders while nothing is happening.
   */
  const setPlayhead = useEditor((s) => s.setPlayhead);
  useEffect(() => {
    let handle = 0;
    let last = -1;

    const tick = (): void => {
      const now = clock.timeMs;
      if (now !== last) {
        last = now;
        setPlayhead(now);
      }
      handle = requestAnimationFrame(tick);
    };

    handle = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(handle); };
  }, [clock, setPlayhead]);



  /**
   * `?frozen=<ms>` parks the playhead at an exact time instead of playing.
   *
   * This is the deterministic render hook the visual tests need — a moving
   * frame cannot have a stable baseline — and it is the same hook M4 uses to
   * compare a preview frame against an exported one at identical times, which
   * is the only way "matches the preview" can actually be asserted.
   */
  /*
   * Not before the design is open and can be drawn, though (D-234): the
   * studio shows an empty frame until the restore has opened the real design,
   * whose first scene can need a moment more to load. Playing in the meantime
   * moved the playhead over nothing and then jumped to the design. An image
   * is left to usePlayOnce, which plays it to its picture moment.
   */
  const restore = useRestore(media);
  const autoplayed = useRef(false);
  useEffect(() => {
    if (autoplayed.current || restore.phase !== 'ready' || renderParams().frozenMs !== null) return undefined;
    let handle = 0;
    const playWhenDrawn = (): void => {
      const { project: open } = useEditor.getState();
      const id = open.scenes[0]?.templateId ?? '';
      const drawable = id === '' || id === DEMO_TEMPLATE_ID || id === PLACEHOLDER_TEMPLATE_ID || peekTemplate(id) !== null;
      if (!drawable) {
        handle = requestAnimationFrame(playWhenDrawn);
        return;
      }
      autoplayed.current = true;
      const image = open.mode === 'showcase' && renderParams().thumbShortEdge === null;
      if (!image && !clock.playing) clock.play();
    };
    playWhenDrawn();
    return () => { cancelAnimationFrame(handle); };
    // Once only. Autoplay is a decision about how the editor *opens*, not a
    // rule to be re-imposed: re-running this on every duration change meant
    // that pausing the preview and then touching anything that alters the
    // timeline's length — adding music, dragging a music clip past the end of
    // the video, retiming or adding a scene — slammed the transport back into
    // play underneath the user. Making the lane span the whole track turned
    // that from occasional into constant, because now every music gesture
    // moves the duration.
  }, [clock, restore.phase]);

  useEffect(() => {
    const frozen = renderParams().frozenMs;
    if (frozen === null) return;
    /*
     * Re-seeks when the document's length changes, which it does once for
     * every Motion Ad: the project starts as a placeholder and only reaches
     * thirty seconds after the ad template has expanded. `seek` clamps to the
     * current duration, so freezing this once on mount parked every ad at the
     * ten-second placeholder length and quietly rendered the wrong frame.
     *
     * Only while the transport is still parked, though. Pressing play releases
     * the freeze, and an ad that finishes expanding after that used to re-park
     * the playhead and pause — mid-playback, from an effect, for a reason the
     * user could not see.
     */
    if (clock.playing) return;
    clock.seek(frozen);
    clock.pause();
  }, [clock, duration]);
  useEffect(() => () => { disposeRenderRig(rig); }, [rig]);

  /**
   * The registry is lazy (D-029), so the active scene's template has to be
   * fetched before the renderer can draw it. renderFrame reads it synchronously
   * from the cache and draws nothing until it lands — one blank frame, not an
   * error.
   */
  const selectedScene = useEditor((s) => s.selectedScene);
  const setLoadedTemplate = useEditor((s) => s.setLoadedTemplate);

  // Every scene's template, not just the selected one: an ad's playhead reaches
  // beat four without anyone having selected it, and a template that is not in
  // the cache by then costs a blank beat rather than a blank frame.
  const templateIds = project.scenes.map((scene) => scene.templateId).join(',');
  const activeTemplateId = project.scenes[selectedScene]?.templateId;
  /*
   * Opening a project or changing the mode empties `template` so the right
   * one is loaded again — but when the project uses the same designs, the ids
   * above do not change and nothing would load it. A reload that reopened
   * the last project before its starter's template had landed left the
   * editor with no template at all: no Looks in Style, generic panels. So
   * being emptied is a reason to load too.
   */
  const templateLoaded = useEditor((s) => s.template !== null);

  useEffect(() => {
    const ids = [...new Set(templateIds.split(',').filter((id) => id.length > 0))]
      .filter((id) => id !== DEMO_TEMPLATE_ID && id !== PLACEHOLDER_TEMPLATE_ID);

    if (ids.length === 0) {
      setLoadedTemplate(null);
      return;
    }

    let cancelled = false;
    Promise.all(ids.map((id) => loadTemplate(id)))
      .then((templates) => {
        if (cancelled) return;
        // Clearing the layer cache forces a rebuild now that build() exists.
        rig.layerCache.clear();
        const active = templates.find((t) => t.id === activeTemplateId);
        setLoadedTemplate(active?.kind === 'scene' ? active : null);
      })
      .catch((error: unknown) => {
        // §16: a malformed or missing template is a build mistake, not
        // something to paper over with an empty artboard.
        console.error('Failed to load a scene template.', error);
        if (cancelled) return;
        // Nor left as a picture that never arrives (D-171): said, with the way to fetch it again.
        useEditor.getState().showToast(designFailureMessage(error), {
          sticky: true,
          urgent: true,
          ...(isChunkLoadError(error) ? { action: { label: 'Reload', run: () => { saveAndReload(useEditor.getState().project); } } } : {}),
        });
      });
    return () => { cancelled = true; };
  }, [templateIds, activeTemplateId, templateLoaded, rig, setLoadedTemplate]);

  /**
   * `?template=<ad-id>` opens straight into an expanded ad, which is what the
   * thumbnail job and the visual suite drive Motion Ads through.
   */
  const setTemplateById = useEditor((s) => s.setTemplate);
  useEffect(() => {
    const pending = pendingAdTemplateId();
    if (pending !== null) setTemplateById(pending, { asBaseline: true });
  }, [setTemplateById]);

  /**
   * Sample photographs, so a new project opens with something to look at
   * (§8.1) — but only the ones this document actually references.
   *
   * The sets are real photography and weigh well over a megabyte (D-049,
   * D-184). A design shows a few, from the set that fits its purpose, and a
   * film references more once it expands; fetching every set up front would
   * spend megabytes on photographs nobody has asked to see. The effect re-runs
   * when the reference set changes, and loadSamples skips what is already in.
   */
  const neededSamples = useMemo(() => sampleNamesIn(project), [project]);

  // Joined, so the effect compares by value rather than by array identity.
  const neededKey = neededSamples.join(',');

  useEffect(() => {
    if (neededKey.length === 0) return;
    let cancelled = false;

    /*
     * Note what this deliberately does *not* do: clear the layer cache.
     *
     * It used to, defensively, and that was dead work. `BuildContext` has no
     * access to the media store at all — a layer carries a `mediaId` and the
     * bitmap is looked up at draw time in image.ts — so a photograph finishing
     * its decode cannot change what `build()` produced. Clearing threw away a
     * valid cache and paid for a full rebuild to get an identical result.
     *
     * It was also a race. The clear fired whenever the decode happened to
     * land, so "rebuilds exactly once when the aspect changes" (§3B) passed or
     * failed depending on whether a fetch resolved inside the test's window —
     * invisible while the samples were 95KB gradients, intermittent once they
     * became real photographs (D-049).
     */
    loadSamples(media, {
      artboardLongestEdge: 1920,
      names: neededKey.split(',') as SampleName[],
    })
      .catch((error: unknown) => {
        if (!cancelled) console.error('Failed to load sample photographs.', error);
      });

    return () => { cancelled = true; };
  }, [neededKey, media]);

  /*
   * The library sounds the project uses (D-156), fetched the same way: only
   * those referenced, and each once. One that cannot be fetched — offline,
   * before it was ever played — says so; its clip shows that it is loading,
   * and an export refuses rather than leaving it out.
   */
  const neededSounds = soundIdsIn(project.audio).join(',');
  useEffect(() => {
    if (neededSounds.length === 0) return;
    let cancelled = false;
    loadSounds(media, neededSounds.split(',')).catch((error: unknown) => {
      if (cancelled) return;
      console.error('Failed to load a library sound.', error);
      useEditor.getState().showToast(error instanceof Error ? error.message : 'A sound could not be loaded.');
    });
    return () => { cancelled = true; };
  }, [neededSounds, media]);

  // Dev-only handle so the visual suite can assert on the real renderer's
  // counters — in particular that build() is not running per frame (§16).
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (globalThis as unknown as { __motionStudio?: unknown }).__motionStudio = {
      stats: rig.stats,
      /*
       * The document's own action pipeline, for tests that set up a state the
       * UI would take many clicks to reach — twenty effects on one scene, say.
       * Development builds only, like the rest of this handle.
       */
      editor: useEditor,
      actions: documentActions,
      /** The UI's own store — pickers, sheets, menus — for tests that open one directly. */
      overlays: useOverlays,
      textCacheSize: () => rig.textCache.size,
      /** Effects' and stickers' drawing (D-180): which groups have arrived, and how often anything drew without its art (always 0). */
      art: { loaded: artGroupLoaded, misses: artMisses },
      /*
       * §10 budgets under one frame of drift across a sixty-second preview,
       * which is met by making the audio clock the only clock (D-054) rather
       * than by keeping two in step. `audioMastered` is how a test can tell
       * which of those is actually happening.
       */
      clock: {
        timeMs: () => clock.timeMs,
        /** Stops and jumps, for tests that need a particular frame. */
        seek: (ms: number) => { clock.pause(); clock.seek(ms); },
        playing: () => clock.playing,
        audioMastered: () => clock.audioMastered,
      },
      /** Where the music sits on the timeline, for the playback tests. */
      audio: {
        clipStartMs: (): number | null => project.audio[0]?.startMs ?? null,
      },
      /** The trial's day-5 notice (D-188), set as the accounts service will set it. */
      trial: { setStatus: setTrialStatus },
    };
  }, [rig, clock, project.audio]);

  /**
   * §10's synced preview. The engine masters the clock while it is sounding,
   * so the visual loop follows the audio device rather than the other way
   * round (D-054).
   */
  /*
   * With each video layer's own sound (D-163), as the export mixes it. The
   * media store's revision is subscribed to so a video's sound is heard once it has
   * decoded; `playedAudio` hands back the same array while nothing that
   * sounds has changed, so playback is not rescheduled for nothing.
   */
  useSyncExternalStore(media.subscribe, media.getRevision, media.getRevision);
  /*
   * Silent while a voice-over is being recorded (D-240): the music would
   * otherwise come out of the speakers and into the microphone. With
   * headphones on, the design is heard, lowered as it will be under the
   * voice (D-244).
   */
  const recordingVoice = useVoiceOver((s) => s.phase !== 'idle');
  const takeStart = useVoiceOver((s) => s.startMs);
  const takeReplaces = useVoiceOver((s) => s.replaceId);
  const headphones = useHearDesignWhileRecording();
  const played = playedAudio(project, media.videoSoundOf);
  const heard = useMemo(
    () => recordingVoice ? heardDuringTake(played, { startMs: takeStart, videoMs: duration, replaceId: takeReplaces }, headphones) : played,
    [recordingVoice, played, takeStart, duration, takeReplaces, headphones],
  );
  useAudioPlayback(clock, heard, media, duration);

  /*
   * §13. Reopen the last project, then keep saving it.
   *
   * Autosave waits for the restore: writing before reading would save the
   * blank project the store starts with straight over the one on disk, which
   * is the single worst thing a save can do.
   */
  const projectsOpen = useEditor((s) => s.projectsOpen);
  const setProjectsOpen = useEditor((s) => s.setProjectsOpen);
  useAutosave(project, media, restore.phase === 'ready');
  // Cloud save (D-195): only does anything while someone is signed in.
  useEffect(() => {
    if (restore.phase !== 'ready') return;
    startCloudSync({
      currentProject: () => useEditor.getState().project,
      watchProject: (listener) => { useEditor.subscribe((state, before) => { if (state.project !== before.project) listener(state.project); }); },
      tell: (message) => { useEditor.getState().showToast(message, { sticky: true }); },
    });
  }, [restore.phase]);
  // Choosing a purpose never swaps the design until the last project has reopened (D-150).
  useEffect(() => { if (restore.phase === 'ready') markRestoreReady(); }, [restore.phase]);

  // Which pickers are open: each is fetched the first time it is (D-173).
  const effectPicker = useOverlays((o) => o.picker !== null);
  const elementPicker = useOverlays((o) => o.elementPicker !== null);
  const photoPicker = useOverlays((o) => o.photoPicker !== null);
  const shortcutsOpen = useOverlays((o) => o.shortcutsOpen);
  const brandKitsOpen = useOverlays((o) => o.brandKitsOpen);

  const exporting = useEditor((s) => s.exporting);
  const setExporting = useEditor((s) => s.setExporting);

  const onExport = useCallback(() => { setExporting(true); }, [setExporting]);
  const showToast = useEditor((s) => s.showToast);
  const onSaveNote = useCallback(() => { showToast('Your work saves automatically.'); }, [showToast]);
  useKeyboard(clock, { onExport, onSaveNote });

  return (
    <MediaProvider store={media}>
      <ClockProvider clock={clock}>
      {/* A phone gets a layout of its own, not this one squeezed (D-109), each a chunk of its own (D-173). */}
      {layout === 'phone'
        ? <PHONE_LAYOUT.Component project={project} clock={clock} rig={rig} media={media} />
        : <WIDE_LAYOUT.Component project={project} clock={clock} rig={rig} media={media} layout={layout} />}
      {/* A window whose code did not download is closed and said, not a crash (D-171). */}
      <LazyWindow open={exporting} part={EXPORT_DIALOG} props={{ onClose: () => { setExporting(false); } }} onFailed={() => { setExporting(false); }} />
      <LazyWindow open={projectsOpen} part={PROJECTS_DIALOG} props={{ onClose: () => { setProjectsOpen(false); } }} onFailed={() => { setProjectsOpen(false); }} />
      <QuickStart />
      {/* Version history (D-195): from the project's menu, signed in. */}
      <VersionHistoryHost />
      {/* A file on a comment or a message can go straight into the open design (D-237). */}
      <InDesignProvider>
        {/* Team designs and their comments (D-202): only while signed in, on a team. */}
        <TeamDesignsHost ready={restore.phase === 'ready'} />
        {/* Messages opens the Inbox in a window over the studio (D-218). */}
        <StudioInboxWindow />
        {/* A file picked with Add to a design in the Inbox, added once the design is open (D-244). */}
        <PendingAttachment ready={restore.phase === 'ready'} />
      </InDesignProvider>
      {/* Ctrl+K, or ⌘K on a Mac: find a design and open it, or start one (D-222). */}
      <StudioSwitcher />
      {/* Describe your design (D-230): nothing at all while AI is switched off. */}
      <AiDesignHost />
      <SubtitlesHost />
      {/* On opening afresh onto saved work: carry on, or start anew (D-168). */}
      <WelcomeBackDialog />
      {/* A video of several scenes, or with sound, asks before it becomes an image (D-168). */}
      <ImageModeConfirm />
      {/* + Photos' file inputs, once, where no closing sheet can take them away (D-165). */}
      <PhotoInputs />
      {/* Where to add scenes, once, after switching an image to Video (D-165). */}
      <SceneTip />
      {/* The trial's day-5 notice (D-188): nothing until the accounts service reports a trial. */}
      <TrialReminder />
      <Toast />
      <ContextMenu />
      {/* The pickers, each fetched the first time it opens (D-173). */}
      <LazyWindow open={effectPicker} part={EFFECT_PICKER} props={{}} onFailed={() => { useOverlays.getState().closePicker(); }} />
      <SoundPicker />
      <VoiceOverRecorder clock={clock} media={media} />
      <LazyWindow open={elementPicker} part={ELEMENT_PICKER} props={{}} onFailed={() => { useOverlays.getState().openElementPicker(null); }} />
      <LazyWindow open={photoPicker} part={PHOTO_PICKER} props={{}} onFailed={() => { useOverlays.getState().openPhotoPicker(null); }} />
      <LazyWindow open={shortcutsOpen} part={SHORTCUTS} props={{}} onFailed={() => { useOverlays.getState().setShortcutsOpen(false); }} />
      {/* Brand kits (D-196), and the logo of the kit new designs arrive in, ready before it is wanted. */}
      <LazyWindow open={brandKitsOpen} part={BRAND_KITS} props={{}} onFailed={() => { useOverlays.getState().setBrandKitsOpen(false); }} />
      <BrandKitMedia />
      </ClockProvider>
    </MediaProvider>
  );
}

