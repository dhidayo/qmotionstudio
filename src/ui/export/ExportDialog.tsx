import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useDialogFocus } from '@/ui/shell/useDialogFocus';
import { useEditor } from '@/state/store';
import { useMediaStore } from '@/ui/media/MediaProvider';
import { useEntitlements } from '@/entitlements';
import {
  canUseOfflineExport, downloadBlob, ExportCancelled, probeFormats, startExport,
  type ExportHandle, type ExportProgress,
} from '@/export';
import {
  DEFAULT_EXPORT, exportSize, frameCount,
  type ExportFormat, type ExportSettings, type FormatAvailability, type QualityTier,
} from '@/export/config';
import { totalDurationMs } from '@/document/select/timeline';
import type { Project } from '@/document/types';
import type { MediaStore } from '@/media/store';
import type { PreviewClock } from '@/core/time/clock';
import { createRenderRig, disposeRenderRig } from '@/core/render/rig';
import { aspectValue, fitContain, renderSizeFor } from '@/core/math/aspect';
import { drawStill, renderStill } from '@/export/stills';
import {
  defaultImagePreset, IMAGE_PRESETS, imageFileName, imageSize, matchingPreset,
  type ImageFormat, type ImagePreset,
} from '@/export/imagePresets';
import {
  CAPTION_LIMITS, CAPTION_PLATFORMS, captionLength, captionWarnings, FRAME_SIZES, SIZE_ORDER, sizeAvailability, sizedFileName,
} from '@/export/sizes';
import type { Aspect, Size } from '@/core/types';
import * as actions from '@/document/actions';
import { pictureMomentMs, type PictureMoment } from '@/export/picture';
import { chosenMomentMs, restMomentMs } from '@/templates/restMoment';
import { playedAudio } from '@/document/select/videoSound';
import { usePreviewClock } from '@/ui/shell/ClockProvider';
import { isAppleTouch } from '@/ui/shell/platform';
import { Button, Row, Section, Segmented } from '@/ui/inspector/controls';
import { exportFailureMessage, KEEP_OPEN, MP4_FALLBACK, WAS_HIDDEN } from '@/ui/shell/failures';
import { useSignInToExport } from './SignInToExport';
import { proFeaturesIn } from '@/entitlements/proContent';
import { lapsedExportMessage, lapsedSizeMessage, lapsedWatermarkMessage, type TeamLapse } from '@/orders/teamLapse';
import { useTeamLapse } from '@/orders/useTeamLapse';
import { WriteCaption } from '@/ai/WriteCaption';

/** One finished file: the size it is, and for a video whether it was filmed as it played (D-127). */
type Made = { readonly aspect: Aspect; readonly file: File; readonly live: boolean; readonly fits: boolean };

/** Which size of how many is being made, when there is more than one (D-191). */
type Step = { readonly aspect: Aspect; readonly index: number; readonly count: number };

type Phase =
  | { kind: 'idle' }
  | { kind: 'running'; progress: ExportProgress; step: Step }
  | { kind: 'done'; made: readonly Made[]; seconds: number; toPhotos: boolean; note: string | null }
  | { kind: 'error'; message: string };

/**
 * §11.8: real progress, a working cancel, and a clear error surface.
 *
 * What can be saved follows the mode (D-155): "allow the Design to be
 * exportable as high definition images … user can be allowed to export as
 * videos as well … On Video, only video can be exported." An image opens on
 * Image, with Video beside it; a video has nothing to choose, which retires
 * D-135's carousel of a video's scenes.
 */
export function ExportDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const project = useEditor((s) => s.project);
  const media = useMediaStore();
  const clock = usePreviewClock();
  const { limits } = useEntitlements(project.mode);
  const imageMode = project.mode === 'showcase';

  const [settings, setSettings] = useState<ExportSettings>(DEFAULT_EXPORT);
  const [what, setWhat] = useState<'image' | 'video'>(imageMode ? 'image' : 'video');
  const making = imageMode ? what : 'video';
  // Chosen here so the header can say the size; offered first is the first the plan can save.
  const [presetId, setPresetId] = useState(() => defaultImagePreset(project.aspect, limits.maxImageShortEdge).id);
  const preset = IMAGE_PRESETS[project.aspect].find((p) => p.id === presetId) ?? defaultImagePreset(project.aspect, limits.maxImageShortEdge);
  const picture = imageSize(project.aspect, preset);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [formats, setFormats] = useState<FormatAvailability[] | null>(null);
  const handle = useRef<ExportHandle | null>(null);

  /*
   * The frame sizes ticked (D-191). The shape being edited is ticked to
   * begin with, so Export does what it always did until another is ticked;
   * a size the design is not made for is never among them.
   */
  const [ticked, setTicked] = useState<readonly Aspect[]>(() => [project.aspect]);
  const sizes = useMemo(
    () => SIZE_ORDER.filter((aspect) => ticked.includes(aspect) && sizeAvailability(project, aspect).available),
    [ticked, project],
  );
  const toggleSize = (aspect: Aspect): void => {
    setTicked((now) => (now.includes(aspect) ? now.filter((a) => a !== aspect) : [...now, aspect]));
  };
  const moment = usePictureMoment(clock, project);

  const size = exportSize(project.aspect, settings);
  const durationMs = totalDurationMs(project);
  const totalFrames = frameCount(durationMs, settings.fps);
  const offline = canUseOfflineExport();

  // Probed at the largest size ticked: what encodes there encodes at the smaller ones.
  const probeSize = sizes
    .map((aspect) => exportSize(aspect, settings))
    .reduce<Size>((largest, next) => (next.w * next.h > largest.w * largest.h ? next : largest), size);
  const probeW = probeSize.w;
  const probeH = probeSize.h;
  const probeFps = settings.fps;
  const probeQuality = settings.quality;
  /** Whether the person picked the format themselves; until then, MP4 gives way to WebM where it must (D-171). */
  const chosenFormat = useRef(false);
  const [fellBack, setFellBack] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    // §11.1: probed per resolution, rate and quality, since support is not uniform across them.
    probeFormats({ w: probeW, h: probeH }, { fps: probeFps, quality: probeQuality })
      .then((probed) => {
        if (cancelled) return;
        setFormats(probed);
        /*
         * §11.9: "Tell the user plainly why MP4 is unavailable." And then use
         * WebM, rather than leaving Export greyed out over a red line until
         * the person works out that the other format is the answer (D-171).
         */
        const mp4 = probed.find((f) => f.format === 'mp4');
        const webm = probed.find((f) => f.format === 'webm');
        if (mp4?.available === false && webm?.available === true && !chosenFormat.current) {
          setSettings((s) => (s.format === 'mp4' ? { ...s, format: 'webm' } : s));
          setFellBack(mp4.reason ?? null);
        } else if (mp4?.available === true) {
          setFellBack(null);
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        /*
         * The encoder's code did not load — offline before it was kept,
         * usually. Said, and Export left pressable to try again, rather than
         * greyed out for good with nothing to explain it (D-171).
         */
        console.error('Could not check which formats this browser can export.', error);
        setFormats([]);
        setPhase({ kind: 'error', message: exportFailureMessage(error) });
      });
    return () => { cancelled = true; };
  }, [probeW, probeH, probeFps, probeQuality]);

  /*
   * A phone may stop a page's work while it is in the background, and an
   * export that silently stopped reads as one still going (D-171). Noted if
   * the tab was hidden while a video was being made, and said beside the
   * progress until it finishes.
   */
  const [wasHidden, setWasHidden] = useState(false);
  const exportRunning = phase.kind === 'running';
  useEffect(() => {
    if (!exportRunning) return;
    const onVisibility = (): void => { if (document.visibilityState === 'hidden') setWasHidden(true); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { document.removeEventListener('visibilitychange', onVisibility); };
  }, [exportRunning]);

  /*
   * Each size ticked, one after another through the same worker (D-191): the
   * same settings, the same watermark and the same length, so a second size
   * can never be had on better terms than the first. The project is never
   * changed: each size is the document drawn in that frame, made here and
   * then let go. On a computer each file is saved as it finishes, so a long
   * run stopped halfway keeps what it made.
   */
  const run = useCallback(() => {
    setWasHidden(false);
    const queue = [...sizes];
    // The shape is named in the file whenever another shape is saved, or only another.
    const tagged = queue.length > 1 || queue[0] !== project.aspect;
    const made: Made[] = [];
    let seconds = 0;

    const finish = (note: string | null): void => {
      // Each file was held back from Downloads where it goes to the share sheet instead.
      const toPhotos = made.some((m) => savesToPhotos(m.file));
      setPhase(made.length === 0 ? { kind: 'idle' } : { kind: 'done', made, seconds, toPhotos, note });
    };

    const next = (index: number): void => {
      const aspect = queue[index];
      if (aspect === undefined) { finish(null); return; }
      const step: Step = { aspect, index, count: queue.length };
      setPhase({ kind: 'running', progress: { stage: 'preparing', frame: 0, totalFrames, path: 'offline' }, step });

      const started = startExport({
        project: aspect === project.aspect ? project : { ...project, aspect },
        settings,
        media,
        watermark: limits.watermark,
        onProgress: (progress) => { setPhase({ kind: 'running', progress, step }); },
      });
      handle.current = started;

      started.result
        .then((result) => {
          const extension = result.fileName.split('.').pop() ?? 'mp4';
          const name = tagged ? sizedFileName(project.name, aspect, extension) : result.fileName;
          const file = new File([result.blob], name, { type: result.blob.type || 'video/mp4' });
          // On a phone the video goes to Photos through the share sheet (D-125);
          // a download there lands in Files, where nobody looks for a video.
          if (!savesToPhotos(file)) downloadBlob(file, name);
          made.push({ aspect, file, live: result.path === 'realtime', fits: true });
          seconds += result.durationMs / 1000;
          handle.current = null;
          next(index + 1);
        })
        .catch((error: unknown) => {
          handle.current = null;
          if (error instanceof ExportCancelled) {
            finish(made.length > 0 ? `Stopped. ${made.length} of ${queue.length} sizes were made.` : null);
            return;
          }
          // §16: never swallow an export error. In plain words, with what to try next (D-171).
          console.error('Export failed.', error);
          if (made.length > 0) finish(`The ${aspect} size could not be made. ${exportFailureMessage(error)}`);
          else setPhase({ kind: 'error', message: exportFailureMessage(error) });
        });
    };
    next(0);
  }, [project, settings, media, totalFrames, limits.watermark, sizes]);

  useEffect(() => () => { handle.current?.cancel(); }, []);
  // Signed out, an export of something Pro asks to sign in first (D-177).
  const signIn = useSignInToExport(project);
  // A team licence that has ended (D-201): its Pro content does not export, and the window says why.
  const lapse = useTeamLapse();
  const lapsedPro = lapse !== null && proFeaturesIn(project, { kind: 'video', durationMs }).length > 0;

  const availability = formats?.find((f) => f.format === settings.format);
  /*
   * The codec probe only gates the *offline* path. Without WebCodecs the probe
   * reports every format unavailable — correctly — and gating on it there
   * would disable the Export button and make the fallback unreachable, which
   * is precisely what happened before the fallback had a test.
   */
  const blocked = offline && availability?.available === false;
  const running = phase.kind === 'running';
  // The fallback is WebM only (§11.9), so the format choice is moot there.
  const formatLocked = !offline;

  // Focus goes in, goes round inside, and comes back when it closes (D-169).
  // Escape closes it as Close does — not while a video is being made, when Close is not offered either.
  const dialogBox = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogBox, running ? {} : { onEscape: onClose });

  const several = sizes.length > 1;
  const summary = making === 'video'
    ? several ? `${sizes.length} sizes · ${settings.shortEdge}p · ${totalFrames} frames` : `${size.w}×${size.h} · ${totalFrames} frames`
    : several ? `${sizes.length} pictures` : `${picture.w}×${picture.h} · one picture`;

  const sizeChoice = (
    <SizeChoice
      project={project}
      media={media}
      atMs={moment.atMs}
      watermark={limits.watermark}
      ticked={sizes}
      onToggle={toggleSize}
      disabled={running}
      sizeOf={(aspect) => (making === 'video'
        ? exportSize(aspect, settings)
        : imageSize(aspect, aspect === project.aspect ? preset : matchingPreset(aspect, preset, limits.maxImageShortEdge)))}
    />
  );

  return (
    <div
      ref={dialogBox}
      className="scrim fixed inset-0 z-40 grid grid-rows-[minmax(0,1fr)] place-items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Export"
    >
      {/* The shared window (D-178): frosted, the same header and footer as every dialog. Look only; every control is as it was.
          Its height is the dimmed screen's, not `dvh`, which does not shrink for the on-screen keyboard (D-193). */}
      <div className="glass ui-dialog max-h-[calc(100%-24px)] w-[400px] max-w-[calc(100vw-24px)] overflow-y-auto overscroll-contain p-5">
        <div className="mb-4 flex items-baseline justify-between gap-3">
          <h2 className="ui-dialog-title">Export</h2>
          <span className="tabular text-[11.5px] text-ink-muted" data-export-summary>
            {summary}
          </span>
        </div>

        {imageMode && !running && (
          <Segmented<'image' | 'video'>
            label="Save as"
            value={what}
            options={[
              { value: 'image', label: 'Image' },
              { value: 'video', label: 'Video' },
            ]}
            onChange={setWhat}
          />
        )}

        {making === 'image' ? (
          <ImageExport preset={preset} onPreset={setPresetId} onClose={onClose} sizes={sizes} moment={moment} sizeChoice={sizeChoice} />
        ) : (<>

        {!offline && (
          <p className="mb-3 rounded-md bg-sunk px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-muted" data-export-fallback>
            This browser has no WebCodecs support, so export falls back to
            real-time recording — WebM only. It takes as long as the clip and
            the result may drop frames.
            {/* The recording films the canvas alone: say so before the music is missed (D-155). */}
            {playedAudio(project, media.videoSoundOf).length > 0 && <> It is also <strong className="text-ink" data-export-silent>without sound</strong>: your music and your videos’ sound will not be in the file.</>}
          </p>
        )}

        {sizeChoice}

        <Section>
          {!formatLocked && (
            <Segmented<ExportFormat>
              label="Format"
              value={settings.format}
              options={[
                { value: 'mp4', label: 'MP4 · H.264' },
                { value: 'webm', label: 'WebM · VP9' },
              ]}
              onChange={(format) => { chosenFormat.current = true; setSettings((s) => ({ ...s, format })); }}
            />
          )}
          <Segmented<720 | 1080>
            label="Resolution"
            value={settings.shortEdge}
            options={[
              { value: 720, label: '720p' },
              { value: 1080, label: '1080p' },
            ]}
            onChange={(shortEdge) => { setSettings((s) => ({ ...s, shortEdge })); }}
          />
          <Segmented<30 | 60>
            label="Frame rate"
            value={settings.fps}
            options={[
              { value: 30, label: '30 fps' },
              { value: 60, label: '60 fps' },
            ]}
            onChange={(fps) => { setSettings((s) => ({ ...s, fps })); }}
          />
          <Segmented<QualityTier>
            label="Quality"
            value={settings.quality}
            options={[
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
              { value: 'high', label: 'High' },
            ]}
            onChange={(quality) => { setSettings((s) => ({ ...s, quality })); }}
          />
        </Section>

        <CaptionField sizes={sizes} />

        {fellBack !== null && settings.format === 'webm' && !formatLocked && (
          <p className="mb-3 rounded-md bg-sunk px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-muted" data-export-mp4-fallback>
            <strong className="text-ink">{MP4_FALLBACK}</strong> {fellBack}
          </p>
        )}

        {blocked && availability.reason !== undefined && (
          <p className="mb-3 text-[11.5px] leading-relaxed text-danger">
            {availability.reason}
          </p>
        )}

        {lapsedPro ? (
          <TeamLapseNote lapse={lapse} text={lapsedExportMessage(lapse).text} />
        ) : limits.watermark && (lapse !== null ? (
          <p className="mb-3 text-[11.5px] text-ink-muted" data-watermark-note data-team-lapsed>
            {lapsedWatermarkMessage(lapse)} {lapse.owner && <PlansLink label="Renew it" />}
          </p>
        ) : (
          <p className="mb-3 text-[11.5px] text-ink-muted" data-watermark-note>
            Free exports carry a small watermark{several ? ', in every size' : ''}. <PlansLink />
          </p>
        ))}

        {phase.kind === 'running' && phase.step.count > 1 && (
          <p className="mb-1 text-[12px] font-semibold text-ink" data-export-step>
            Size {phase.step.index + 1} of {phase.step.count} · {phase.step.aspect} {FRAME_SIZES[phase.step.aspect].name}
          </p>
        )}
        {phase.kind === 'running' && <Progress progress={phase.progress} />}
        {phase.kind === 'running' && (
          <p className="mb-3 text-[11.5px] leading-relaxed text-ink-muted" data-export-keep-open role={wasHidden ? 'alert' : undefined}>
            {wasHidden ? WAS_HIDDEN : KEEP_OPEN}
          </p>
        )}

        {phase.kind === 'done' && (
          <Finished kind="video" made={phase.made} seconds={phase.seconds} toPhotos={phase.toPhotos} note={phase.note} />
        )}

        {/* Said, because it explains a jerky file: this browser could only film the preview as it played (D-127). */}
        {phase.kind === 'done' && phase.made.some((m) => m.live) && (
          <p className="mb-3 rounded-md bg-sunk px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-muted" data-export-live>
            This browser could not render the video frame by frame, so it was recorded as it played — any stutter in the
            preview is in the file. Chrome, Edge or an up-to-date Safari export frame by frame.
          </p>
        )}

        {phase.kind === 'error' && (
          <p className="mb-3 text-[11.5px] leading-relaxed text-danger">
            {phase.message}
          </p>
        )}

        {/* Secondary first, the window's one CTA last (D-178). */}
        <div className="ui-dialog-foot mt-4">
          {running ? (
            <Button variant="danger" onClick={() => { handle.current?.cancel(); }}>
              Cancel
            </Button>
          ) : (
            <>
              <Button onClick={onClose}>Close</Button>
              {/* The window's one main action keeps the accent, as Export does in the bar (D-176). */}
              <Button variant="cta" onClick={() => { signIn.ask({ kind: 'video', durationMs }, run); }} disabled={blocked || lapsedPro || formats === null || sizes.length === 0}>
                {phase.kind === 'done' ? 'Export again' : several ? `Export ${sizes.length} sizes` : 'Export'}
              </Button>
            </>
          )}
        </div>
        </>)}
      </div>
    </div>
  );
}

/**
 * Whether this device saves a video by sharing it (D-125).
 *
 * A web page cannot write into the Photos app. On an iPhone or iPad the way
 * there is the share sheet, whose "Save Video" puts the clip in Photos; a
 * download goes to Files instead, which is not where anyone looks for a video
 * they just made. Android phones share too, and their Gallery shows
 * downloads, so they get both. A computer just downloads.
 */
function savesToPhotos(file: File | readonly File[]): boolean {
  if (typeof navigator.canShare !== 'function') return false;
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (!touch) return false;
  try {
    const files: File[] = file instanceof File ? [file] : [...file];
    return navigator.canShare({ files });
  } catch {
    return false;
  }
}

/**
 * The picture moment as React state (D-155): the frame Export → Image saves,
 * re-read whenever the transport changes — a pause, a seek, the play ending.
 * Between those it cannot change: while playing it is the picture moment.
 */
function usePictureMoment(clock: PreviewClock | null, project: Project): PictureMoment {
  const videoMs = totalDurationMs(project);
  const restMs = restMomentMs(project);
  const chosen = chosenMomentMs(project) !== null;
  const subscribe = useCallback(
    (onChange: () => void) => (clock === null ? () => undefined : clock.subscribe(onChange)),
    [clock],
  );
  // A string, so an unchanged moment is the same snapshot.
  const key = useSyncExternalStore(subscribe, () => {
    const moment = pictureMomentMs({
      videoMs,
      restMs,
      clockMs: clock?.timeMs ?? 0,
      playing: clock?.playing ?? false,
      ended: clock?.ended ?? false,
      chosen,
    });
    return `${moment.atMs}|${moment.source}`;
  });
  const [at, source] = key.split('|');
  return { atMs: Number(at), source: source === 'paused' || source === 'chosen' ? source : 'rest' };
}

/** In whole hundredths, as the slider's readout says it: the last frame of 10s is 9.99s, not 10.00s. */
const seconds = (ms: number): string => `${(Math.floor(ms / 10) / 100).toFixed(2)}s`;

/**
 * An image as a picture (D-155): "high definition images, which can serve as
 * … picture posting, thumbnail pictures for youtube videos or blogposts".
 *
 * The sizes are offered as what they are for, in the image's own frame shape
 * (`IMAGE_PRESETS`), as PNG or JPG; a YouTube thumbnail is a JPG kept under
 * YouTube's 2 MB. The picture is the frame on screen — the picture moment,
 * or the frame paused on — shown small above the choices, with the moment
 * named. Free saves up to full HD with the watermark; Pro up to 4K.
 *
 * Other frame shapes ticked under Sizes (D-191) are saved beside it, each at
 * the matching size for its shape (`matchingPreset`), never past the plan.
 */
function ImageExport({
  preset,
  onPreset,
  onClose,
  sizes,
  moment,
  sizeChoice,
}: {
  preset: ImagePreset;
  onPreset: (id: string) => void;
  onClose: () => void;
  /** The frame shapes ticked, in the order they are saved. */
  sizes: readonly Aspect[];
  moment: PictureMoment;
  sizeChoice: React.JSX.Element;
}): React.JSX.Element {
  const project = useEditor((s) => s.project);
  const media = useMediaStore();
  const clock = usePreviewClock();
  const { limits } = useEntitlements(project.mode);
  const [chosenFormat, setFormat] = useState<ImageFormat>('png');
  // A destination that takes only one format decides it.
  const format = preset.format ?? chosenFormat;
  const locked = preset.shortEdge > limits.maxImageShortEdge;
  const restMs = restMomentMs(project);
  const [state, setState] = useState<
    | { kind: 'idle' }
    | { kind: 'running'; step: Step }
    | { kind: 'done'; made: readonly Made[]; share: boolean; note: string | null }
    | { kind: 'error'; message: string }
  >({ kind: 'idle' });
  // Signed out, a picture with something Pro in it asks to sign in first (D-177).
  const signIn = useSignInToExport(project);
  const several = sizes.length > 1;
  // A team licence that has ended (D-201): a Pro design or a video clip in the picture does not export.
  const lapse = useTeamLapse();
  const lapsedPro = lapse !== null && proFeaturesIn(project, { kind: 'image', shortEdge: Math.min(preset.shortEdge, limits.maxImageShortEdge) }).length > 0;

  const run = (): void => {
    const queue = [...sizes];
    const made: Made[] = [];
    const draw = async (): Promise<void> => {
      for (const [index, aspect] of queue.entries()) {
        setState({ kind: 'running', step: { aspect, index, count: queue.length } });
        // The chosen size for the shape being edited; the matching one for each other shape.
        const own = aspect === project.aspect;
        const option = own ? preset : matchingPreset(aspect, preset, limits.maxImageShortEdge);
        const optionFormat = own ? format : option.format ?? chosenFormat;
        const optionSize = imageSize(aspect, option);
        const { blob, fits } = await renderStill({
          project: own ? project : { ...project, aspect },
          media,
          size: optionSize,
          atMs: moment.atMs,
          watermark: limits.watermark,
          format: optionFormat,
          maxBytes: option.maxBytes,
        });
        const file = new File([blob], imageFileName(project.name, optionSize, optionFormat), { type: blob.type || (optionFormat === 'png' ? 'image/png' : 'image/jpeg') });
        // On a phone the picture goes to Photos through the share sheet (D-125).
        if (!savesToPhotos(file)) downloadBlob(file, file.name);
        made.push({ aspect, file, live: false, fits });
      }
    };
    draw()
      .then(() => { setState({ kind: 'done', made, share: made.some((m) => savesToPhotos(m.file)), note: null }); })
      .catch((error: unknown) => {
        // §16: an export error is said, never swallowed.
        console.error('Image export failed.', error);
        const message = error instanceof Error ? error.message : String(error);
        setState(made.length > 0
          ? { kind: 'done', made, share: made.some((m) => savesToPhotos(m.file)), note: `Not every size could be drawn. ${message}` }
          : { kind: 'error', message });
      });
  };

  const running = state.kind === 'running';

  return (
    <div data-export-image>
      <div className="mb-3 flex items-center gap-3">
        <StillPreview project={project} media={media} atMs={moment.atMs} watermark={limits.watermark} />
        <div className="min-w-0 flex-1 text-[11.5px] leading-relaxed text-ink-muted" data-picture-moment={moment.source}>
          {moment.source === 'chosen' ? (
            <>
              <p className="font-semibold text-ink">Your chosen frame · {seconds(moment.atMs)}</p>
              <p>Where the design comes to rest, chosen with “Use this frame”. Pause on another frame to save that one instead.</p>
            </>
          ) : moment.source === 'rest' ? (
            <>
              <p className="font-semibold text-ink">Picture moment · {seconds(moment.atMs)}</p>
              <p>Where the design comes to rest. Pause on another frame to save that one, or choose it with “Use this frame”.</p>
            </>
          ) : (
            <>
              <p className="font-semibold text-ink">The frame you paused on · {seconds(moment.atMs)}</p>
              {restMs !== null && clock !== null && (
                <button
                  type="button"
                  onClick={() => { clock.pause(); clock.seek(restMs); }}
                  className="ui-btn ui-btn--secondary ui-btn--sm mt-1.5"
                >
                  {chosenMomentMs(project) === null ? 'Use the picture moment' : 'Use your chosen frame'}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {sizeChoice}

      <Section>
        <Row label="Resolution" {...(several ? { hint: `For ${project.aspect}; the other sizes match it` } : {})}>
          {/* One column that may shrink, so a long use is cut short rather than widening the dialog. */}
          <div role="radiogroup" aria-label="Resolution" className="grid grid-cols-1 gap-1">
            {IMAGE_PRESETS[project.aspect].map((option) => {
              const optionSize = imageSize(project.aspect, option);
              const active = option.id === preset.id;
              const pro = option.shortEdge > limits.maxImageShortEdge;
              const dims = `${optionSize.w} × ${optionSize.h}`;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={`${dims}, ${option.use}${pro ? ', Pro' : ''}`}
                  onClick={() => { onPreset(option.id); }}
                  // A row on the shared look; the chosen size ringed in ink on the grey tint (D-178).
                  className="ui-row flex min-h-9 items-center gap-2 px-2.5 py-1.5 text-left pointer-coarse:min-h-11"
                >
                  <span className="tabular w-[84px] shrink-0 text-[12px] font-semibold text-ink">{dims}</span>
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-muted">{option.use}</span>
                  {pro && <span className="ui-badge ui-badge--pro shrink-0">Pro</span>}
                </button>
              );
            })}
          </div>
        </Row>
        {preset.format === undefined ? (
          <Segmented<ImageFormat>
            label="Format"
            value={format}
            options={[
              { value: 'png', label: 'PNG · sharpest' },
              { value: 'jpeg', label: 'JPG · smaller file' },
            ]}
            onChange={setFormat}
          />
        ) : (
          <Row label="Format">
            <p className="text-[11.5px] text-ink-muted" data-format-note>{preset.why ?? (format === 'png' ? 'PNG' : 'JPG')}</p>
          </Row>
        )}
      </Section>

      <CaptionField sizes={sizes} />

      {lapsedPro ? (
        <TeamLapseNote lapse={lapse} text={lapsedExportMessage(lapse).text} />
      ) : locked && lapse !== null ? (
        <TeamLapseNote lapse={lapse} text={lapsedSizeMessage(lapse, limits.maxImageShortEdge)} />
      ) : locked && (
        <p className="mb-3 rounded-md bg-pro-soft px-3 py-2.5 text-[11.5px] leading-relaxed text-ink" data-image-pro>
          <strong className="text-pro">Pro</strong> saves pictures up to 4K. Free pictures go up to {limits.maxImageShortEdge} pixels on the short side.
        </p>
      )}
      {limits.watermark && !locked && !lapsedPro && (lapse !== null
        ? <p className="mb-3 text-[11.5px] text-ink-muted" data-watermark-note data-team-lapsed>{lapsedWatermarkMessage(lapse)} {lapse.owner && <PlansLink label="Renew it" />}</p>
        : <p className="mb-3 text-[11.5px] text-ink-muted" data-watermark-note>Free pictures carry the small watermark{several ? ', in every size' : ''}. <PlansLink /></p>)}

      {state.kind === 'running' && (
        <p className="mb-3 text-[12px] text-ink-muted" role="status">
          {state.step.count > 1
            ? `Drawing the ${state.step.aspect} picture, ${state.step.index + 1} of ${state.step.count}…`
            : 'Drawing the picture…'}
        </p>
      )}
      {state.kind === 'error' && <p className="mb-3 text-[11.5px] text-danger">{state.message}</p>}
      {state.kind === 'done' && <Finished kind="image" made={state.made} seconds={null} toPhotos={state.share} note={state.note} />}

      <div className="ui-dialog-foot mt-4">
        <Button onClick={onClose}>Close</Button>
        <Button variant="cta" onClick={() => { signIn.ask({ kind: 'image', shortEdge: preset.shortEdge }, run); }} disabled={running || locked || lapsedPro || sizes.length === 0}>
          {state.kind === 'done' ? 'Export again' : several ? `Export ${sizes.length} images` : 'Export image'}
        </Button>
      </div>
    </div>
  );
}

/** The largest the preview is drawn, in CSS pixels: a glance, not a second artboard. */
const PREVIEW_BOX = { w: 132, h: 132 };

/**
 * The picture, small, as it will be saved (D-155) — drawn by the exporter's
 * own renderer on a rig of its own, never the artboard's (D-001), and
 * redrawn a moment after the frame or the document changes.
 */
function StillPreview({
  project,
  media,
  atMs,
  watermark,
}: {
  project: Project;
  media: MediaStore;
  atMs: number;
  watermark: boolean;
}): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = fitContain(PREVIEW_BOX, aspectValue(project.aspect));
  const dpr = typeof devicePixelRatio === 'number' ? Math.min(devicePixelRatio, 2) : 1;
  const backing = renderSizeFor(project.aspect, Math.round(Math.min(box.w, box.h) * dpr));
  // Built again on a change of plan, so the watermark comes and goes with it (§12).
  const rig = useMemo(() => createRenderRig(media, () => watermark), [media, watermark]);
  useEffect(() => () => { disposeRenderRig(rig); }, [rig]);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d', { alpha: false });
    if (!ctx) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      drawStill(ctx, project, media, atMs, rig).catch((error: unknown) => {
        if (!cancelled) console.error('Could not draw the picture preview.', error);
      });
    }, 120);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [project, media, atMs, rig, backing.w, backing.h]);

  return (
    // As wide as the box whatever the shape, so the words beside it line up; as tall as the picture.
    <span className="grid shrink-0 items-center justify-items-start" style={{ width: PREVIEW_BOX.w, height: box.h }}>
      <canvas
        ref={canvas}
        width={backing.w}
        height={backing.h}
        aria-label="The picture, as it will be saved"
        data-still-preview
        className="block rounded-md border border-edge bg-sunk"
        style={{ width: box.w, height: box.h }}
      />
    </span>
  );
}

/**
 * Sizes (D-191): every frame shape, with the places it suits, to tick one or
 * more of. The shape being edited is marked; a shape the design is not made
 * for is shown, greyed, with the reason. A ticked size shows the design in
 * it, small, drawn by the real renderer; an unticked one shows only its
 * outline, so nothing is drawn that nobody asked to see.
 */
function SizeChoice({
  project,
  media,
  atMs,
  watermark,
  ticked,
  onToggle,
  disabled,
  sizeOf,
}: {
  project: Project;
  media: MediaStore;
  atMs: number;
  watermark: boolean;
  ticked: readonly Aspect[];
  onToggle: (aspect: Aspect) => void;
  disabled: boolean;
  sizeOf: (aspect: Aspect) => Size;
}): React.JSX.Element {
  const id = useId();
  return (
    <fieldset className="mb-3 min-w-0" data-export-sizes>
      <legend className="mb-1 flex w-full items-baseline justify-between gap-2 text-[11px] text-ink-muted">
        <span>Sizes</span>
      </legend>
      <p className="mb-1.5 text-[11px] leading-snug text-ink-faint" id={`${id}-about`}>
        One design, saved in each size you tick. Your project stays {project.aspect}.
      </p>
      <div className="grid gap-1">
        {SIZE_ORDER.map((aspect) => {
          const availability = sizeAvailability(project, aspect);
          const on = availability.available && ticked.includes(aspect);
          const own = aspect === project.aspect;
          const frame = FRAME_SIZES[aspect];
          const dims = sizeOf(aspect);
          const describedBy = `${id}-${aspect}`;
          return (
            <label
              key={aspect}
              data-size={aspect}
              data-unavailable={availability.available ? undefined : ''}
              className={`ui-row flex min-h-12 items-center gap-2.5 px-2.5 py-1.5 ${on ? 'row-on' : ''} ${availability.available && !disabled ? 'cursor-pointer' : ''}`}
            >
              <input
                type="checkbox"
                // The whole row is its label; on a phone the box itself is 24px too (WCAG 2.5.8).
                className="size-4 shrink-0 max-sm:size-6 pointer-coarse:size-6"
                checked={on}
                disabled={!availability.available || disabled}
                onChange={() => { onToggle(aspect); }}
                aria-label={`${aspect} ${frame.name}${own ? ', the size you are editing' : ''}`}
                aria-describedby={describedBy}
              />
              <SizeThumb project={project} media={media} aspect={aspect} atMs={atMs} watermark={watermark} drawn={on} dim={!availability.available} />
              <span className={`min-w-0 flex-1 ${availability.available ? '' : 'opacity-70'}`}>
                <span className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="tabular text-[12px] font-semibold text-ink">{aspect}</span>
                  <span className="text-[12px] text-ink">{frame.name}</span>
                  {own && <span className="ui-badge ui-badge--quiet" aria-hidden>Editing</span>}
                </span>
                <span id={describedBy} className={`block text-[11px] leading-snug ${availability.available ? 'text-ink-muted' : 'text-ink'}`} data-size-reason={availability.available ? undefined : ''}>
                  {availability.available ? frame.platforms : `Not available. ${availability.reason}`}
                </span>
              </span>
              {availability.available && (
                <span className="tabular shrink-0 text-[10.5px] text-ink-faint" aria-hidden>{dims.w}×{dims.h}</span>
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** The box a size's preview fits in, in CSS pixels. */
const THUMB_BOX = { w: 40, h: 40 };

/**
 * One size, small (D-191): the design in that frame, drawn by the exporter's
 * own renderer on a rig of its own (D-001) a moment after it is ticked or
 * the design changes. Unticked, only the frame's outline.
 */
function SizeThumb({
  project,
  media,
  aspect,
  atMs,
  watermark,
  drawn,
  dim,
}: {
  project: Project;
  media: MediaStore;
  aspect: Aspect;
  atMs: number;
  watermark: boolean;
  drawn: boolean;
  dim: boolean;
}): React.JSX.Element {
  const box = fitContain(THUMB_BOX, aspectValue(aspect));
  return (
    <span className="grid shrink-0 place-items-center" style={{ width: THUMB_BOX.w, height: THUMB_BOX.h }}>
      {drawn ? (
        <ThumbCanvas project={project} media={media} aspect={aspect} atMs={atMs} watermark={watermark} box={box} />
      ) : (
        <span aria-hidden className={`block rounded-[3px] border-2 ${dim ? 'border-dashed border-ink-faint' : 'border-ink-faint'}`} style={{ width: box.w, height: box.h }} />
      )}
    </span>
  );
}

function ThumbCanvas({
  project,
  media,
  aspect,
  atMs,
  watermark,
  box,
}: {
  project: Project;
  media: MediaStore;
  aspect: Aspect;
  atMs: number;
  watermark: boolean;
  box: Size;
}): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dpr = typeof devicePixelRatio === 'number' ? Math.min(devicePixelRatio, 2) : 1;
  const backing = renderSizeFor(aspect, Math.round(Math.min(box.w, box.h) * dpr));
  const rig = useMemo(() => createRenderRig(media, () => watermark), [media, watermark]);
  useEffect(() => () => { disposeRenderRig(rig); }, [rig]);
  // The same document in this frame; the project itself is never changed.
  const sized = useMemo(() => (project.aspect === aspect ? project : { ...project, aspect }), [project, aspect]);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d', { alpha: false });
    if (!ctx) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      drawStill(ctx, sized, media, atMs, rig).catch((error: unknown) => {
        if (!cancelled) console.error('Could not draw the size preview.', error);
      });
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [sized, media, atMs, rig, backing.w, backing.h]);

  return (
    <canvas
      ref={canvas}
      width={backing.w}
      height={backing.h}
      aria-hidden
      data-size-preview={aspect}
      className="block rounded-[3px] border border-edge bg-sunk"
      style={{ width: box.w, height: box.h }}
    />
  );
}

/** "2,200", as the limits are written. */
const thousands = (n: number): string => n.toLocaleString('en-GB');

/**
 * The caption (D-191): plain words to post with the design, saved with the
 * project as they are typed, and copied for the share sheet. The four
 * platforms' limits are said under it; a caption past the limit of a ticked
 * size's platform is warned about, by name.
 */
function CaptionField({ sizes }: { sizes: readonly Aspect[] }): React.JSX.Element {
  const caption = useEditor((s) => s.project.caption ?? '');
  const dispatch = useEditor((s) => s.dispatch);
  const endInteraction = useEditor((s) => s.endInteraction);
  const id = useId();
  const length = captionLength(caption);
  const warnings = captionWarnings(caption, sizes);
  return (
    <div className="mb-3" data-caption>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <label htmlFor={`${id}-field`} className="text-[11px] text-ink-muted">Caption</label>
        <WriteCaption />
        <span id={`${id}-count`} className={`tabular text-[10.5px] ${warnings.length > 0 ? 'font-semibold text-danger' : 'text-ink-faint'}`} data-caption-count>
          {thousands(length)} {length === 1 ? 'character' : 'characters'}
        </span>
      </div>
      <textarea
        id={`${id}-field`}
        value={caption}
        rows={3}
        placeholder="Words to post with it. Copied for you when you share."
        onChange={(event) => { dispatch(actions.setCaption(event.target.value)); }}
        onBlur={endInteraction}
        aria-describedby={`${id}-count ${id}-limits ${id}-warn`}
        aria-invalid={warnings.length > 0 ? true : undefined}
        className="ui-field block w-full resize-y px-2.5 py-1.5 text-[12px] leading-snug"
      />
      <p id={`${id}-limits`} className="mt-1 text-[10.5px] leading-snug text-ink-faint">
        Limits: {CAPTION_PLATFORMS.map((platform) => `${platform} ${thousands(CAPTION_LIMITS[platform])}`).join(' · ')}
      </p>
      {/* Read out when the platforms it is too long for change, not on every key. */}
      <p id={`${id}-warn`} aria-live="polite" className="text-[11.5px] leading-snug text-danger" data-caption-warning={warnings.length > 0 ? '' : undefined}>
        {warnings.length > 0 && <>Too long for {warnings.map((w) => `${w.platform}, which takes ${thousands(w.limit)}`).join(', and for ')}. Shorten it before you post there.</>}
      </p>
    </div>
  );
}

/** Copies the caption and says so, as one notice (D-191). */
function copyCaption(caption: string): void {
  if (caption.trim() === '') return;
  const { showToast } = useEditor.getState();
  // Absent outside a secure page, whatever the types say.
  const clipboard = navigator.clipboard as Clipboard | undefined;
  if (clipboard === undefined) {
    showToast('This browser could not copy the caption. Select it in the box and copy it.');
    return;
  }
  clipboard.writeText(caption)
    .then(() => { showToast('Caption copied. Paste it into your post.'); })
    .catch((error: unknown) => {
      console.error('Copying the caption failed.', error);
      showToast('This browser could not copy the caption. Select it in the box and copy it.');
    });
}

/**
 * What was made, and where it went. On a computer each file is already
 * saved; on a phone they are offered to Photos through the share sheet
 * (D-125), all at once where the phone takes several, else one by one.
 * With a caption, a Copy caption button for whoever saves rather than shares.
 */
function Finished({
  kind,
  made,
  seconds: took,
  toPhotos,
  note,
}: {
  kind: 'video' | 'image';
  made: readonly Made[];
  seconds: number | null;
  toPhotos: boolean;
  note: string | null;
}): React.JSX.Element {
  const caption = useEditor((s) => s.project.caption ?? '');
  const hasCaption = caption.trim() !== '';
  const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  const first = made[0];

  return (
    <>
      {note !== null && <p className="mb-2 text-[11.5px] leading-relaxed text-danger" role="alert">{note}</p>}
      {toPhotos ? (
        <SaveToPhotos kind={kind} made={made} caption={caption} />
      ) : made.length === 1 && first !== undefined ? (
        kind === 'video' ? (
          <p className="mb-3 text-[11.5px] leading-relaxed text-ink-muted">
            Saved <strong className="text-ink">{first.file.name}</strong> —{' '}
            {(first.file.size / 1024 / 1024).toFixed(1)}MB in {(took ?? 0).toFixed(1)}s.
          </p>
        ) : (
          <p className="mb-3 text-[11.5px] leading-relaxed text-ink-muted" data-image-done>
            Saved <strong className="text-ink">{first.file.name}</strong> — {mb(first.file.size)}.
            {!first.fits && ' That is larger than this size allows; a design with fewer photos makes a smaller file.'}
          </p>
        )
      ) : (
        <div className="mb-3" data-export-files {...(kind === 'image' ? { 'data-image-done': '' } : {})}>
          <p className="mb-1.5 text-[11.5px] text-ink-muted">
            Saved {made.length} files to your downloads{took !== null ? ` in ${took.toFixed(1)}s` : ''}:
          </p>
          <ul className="grid gap-1">
            {made.map((m) => (
              <li key={m.file.name} className="ui-row flex items-center gap-2 px-2.5 py-1.5 text-[11.5px]">
                <span className="tabular w-9 shrink-0 font-semibold text-ink">{m.aspect}</span>
                <span className="min-w-0 flex-1 truncate text-ink" title={m.file.name}>{m.file.name}</span>
                <span className="tabular shrink-0 text-ink-faint">{mb(m.file.size)}</span>
              </li>
            ))}
          </ul>
          {made.some((m) => !m.fits) && <p className="mt-1.5 text-[11.5px] text-ink-muted">One is larger than its size allows; a design with fewer photos makes a smaller file.</p>}
        </div>
      )}
      {hasCaption && !toPhotos && (
        <button type="button" onClick={() => { copyCaption(caption); }} className="ui-btn ui-btn--secondary mb-3 min-h-9 w-full text-[13px] pointer-coarse:min-h-11" data-copy-caption>
          Copy caption
        </button>
      )}
    </>
  );
}

/**
 * The finished files, offered to Photos first and to Files second (D-125).
 * Shared together where the phone takes several files at once, with the
 * caption as the share's text; the caption is copied as well, since most
 * apps drop the text when files come with it (D-191).
 */
function SaveToPhotos({ kind, made, caption }: { kind: 'video' | 'image'; made: readonly Made[]; caption: string }): React.JSX.Element {
  const [error, setError] = useState<string | null>(null);
  // Said once the sheet reports it went through (D-139): "no notifications if
  // it has been saved or not… would have helped the users from clicking multiple times".
  const [sent, setSent] = useState<readonly string[]>([]);
  // An iPad asks for the desktop site, so it says "Macintosh" — with a touch screen.
  const apple = isAppleTouch();
  const files = made.map((m) => m.file);
  const together = files.length === 1 || canShareFiles(files);
  const hasCaption = caption.trim() !== '';
  const allSent = made.every((m) => sent.includes(m.file.name));
  const noun = kind === 'video' ? 'video' : 'picture';
  const nouns = made.length === 1 ? `Your ${noun} is` : `Your ${made.length} ${noun}s are`;

  const share = (batch: readonly File[]): void => {
    setError(null);
    // Copied first, in the same tap: the share sheet takes the tap's permission once it opens.
    if (hasCaption) copyCaption(caption);
    const data: ShareData = { files: [...batch], title: batch.length === 1 ? batch[0]?.name ?? '' : `${batch.length} files` };
    const withText: ShareData = hasCaption ? { ...data, text: caption } : data;
    // Needs the tap that called it: the share sheet only opens from a gesture.
    navigator.share(canShareData(withText) ? withText : data)
      .then(() => { setSent((now) => [...now, ...batch.map((f) => f.name)]); })
      .catch((reason: unknown) => {
        // Closing the sheet is a choice, not a failure.
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        console.error('Sharing the export failed.', reason);
        setError(reason instanceof Error ? reason.message : String(reason));
      });
  };

  return (
    <div className="mb-3" data-save-to-photos>
      <p className="mb-2 text-[12px] leading-relaxed text-ink-muted">
        {nouns} ready{made.length === 1 && made[0] !== undefined ? ` · ${(made[0].file.size / 1024 / 1024).toFixed(1)} MB` : ''}.{' '}
        {apple
          ? <>Tap <strong className="text-ink">Save to Photos</strong>, then <strong className="text-ink">{kind === 'video' ? 'Save Video' : 'Save Image'}</strong>.</>
          : made.length === 1 ? 'Save it to your gallery or send it straight to an app.' : 'Save them to your gallery or send them straight to an app.'}
        {hasCaption && ' Your caption is copied when you share.'}
      </p>
      {together ? (
        allSent ? (
          <p className="ui-row row-on flex min-h-12 items-center gap-2 px-3 py-3 text-[14px] font-semibold text-ink" role="status" data-saved>
            <span aria-hidden>✓</span> {apple ? `Saved. ${made.length === 1 ? `Your ${noun} is` : `Your ${noun}s are`} in Photos.` : 'Done. Sent where you chose.'}
          </p>
        ) : (
          <button type="button" onClick={() => { share(files); }} className="ui-btn ui-btn--primary min-h-12 w-full text-[15px]">
            {apple ? 'Save to Photos' : 'Save or share'}
          </button>
        )
      ) : (
        // This phone shares one file at a time: one button each, ticked off as it goes.
        <div className="grid gap-1.5" data-share-each>
          {made.map((m) => (sent.includes(m.file.name) ? (
            <p key={m.file.name} className="ui-row row-on flex min-h-11 items-center gap-2 px-3 py-2 text-[13px] font-semibold text-ink" role="status" data-saved>
              <span aria-hidden>✓</span> {m.aspect} saved
            </p>
          ) : (
            <button key={m.file.name} type="button" onClick={() => { share([m.file]); }} className="ui-btn ui-btn--primary min-h-11 w-full text-[14px]">
              {apple ? `Save ${m.aspect} to Photos` : `Save or share ${m.aspect}`}
            </button>
          )))}
        </div>
      )}
      <button
        type="button"
        onClick={() => { for (const file of files) downloadBlob(file, file.name); }}
        className="ui-btn ui-btn--secondary mt-2 min-h-11 w-full text-[13px]"
      >
        Save to Files instead
      </button>
      {hasCaption && (
        <button type="button" onClick={() => { copyCaption(caption); }} className="ui-btn ui-btn--secondary mt-2 min-h-11 w-full text-[13px]" data-copy-caption>
          Copy caption
        </button>
      )}
      {error !== null && (
        <p className="mt-2 text-[11.5px] text-danger">Could not open sharing: {error}</p>
      )}
    </div>
  );
}

function canShareFiles(files: readonly File[]): boolean {
  return canShareData({ files: [...files] });
}

function canShareData(data: ShareData): boolean {
  if (typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare(data);
  } catch {
    return false;
  }
}

function Progress({ progress }: { progress: ExportProgress }): React.JSX.Element {
  const pct = progress.totalFrames > 0 ? (progress.frame / progress.totalFrames) * 100 : 0;
  const label =
    progress.stage === 'preparing'
      ? 'Preparing…'
      : progress.stage === 'finalising'
        ? 'Finalising…'
        : `Encoding frame ${progress.frame} of ${progress.totalFrames}`;

  return (
    <div className="mb-3">
      <div className="mb-1 flex items-baseline justify-between">
        <span className="text-[11.5px] text-ink-muted">{label}</span>
        <span className="tabular text-[11.5px] text-ink-muted">{pct.toFixed(0)}%</span>
      </div>
      {/* A hairline track and an ink fill (D-178): the accent stays on Export. */}
      <div className="ui-progress w-full">
        <span style={{ transform: `scaleX(${pct / 100})` }} />
      </div>
    </div>
  );
}

/**
 * Pro's prices, from the watermark's note (D-188): the pricing page, in a new
 * tab, so the export and the design stay where they are.
 */
function PlansLink({ label = 'See Pro plans' }: { label?: string }): React.JSX.Element {
  return (
    <a href="/pricing" target="_blank" rel="noopener" data-plans-link className="font-semibold text-ink underline underline-offset-2">
      {label}<span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/**
 * Why a Pro export stopped (D-201): the team's licence ended. The owner is
 * offered the pricing page to renew; a member is told to ask the owner.
 */
function TeamLapseNote({ lapse, text }: { lapse: TeamLapse; text: string }): React.JSX.Element {
  return (
    <p className="mb-3 rounded-md bg-pro-soft px-3 py-2.5 text-[11.5px] leading-relaxed text-ink" data-team-lapsed={lapse.owner ? 'owner' : 'member'} role="status">
      {text}{lapse.owner && <> <PlansLink label="Renew your team" /></>}
    </p>
  );
}
