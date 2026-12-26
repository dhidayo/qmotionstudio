import { create } from 'zustand';
import * as actions from '@/document/actions';
import { totalDurationMs } from '@/document/select/timeline';
import type { AudioClip } from '@/document/types';
import type { PreviewClock } from '@/core/time/clock';
import {
  CANNOT_RECORD,
  COUNT_IN_SECONDS,
  VOICE_SAMPLE_RATE,
  clockText,
  micErrorMessage,
  recordingType,
  takeStartMs,
  takeWindow,
} from '@/core/audio/voiceTake';
import { decodeAudio } from '@/media/audio/decode';
import { encodeWav } from '@/media/audio/wav';
import type { MediaStore } from '@/media/store';
import { useEditor } from '@/state/store';

/**
 * Recording a voice-over (D-240): "Users can speak through play and it will
 * lay it over video designs."
 *
 * Press Record and the microphone is asked for, then, and only then. A
 * three-second count-in follows, then the video plays from the playhead while
 * the microphone records; Stop, or the end of the video, finishes the take.
 * The studio is silent throughout, so the music never leaks into the
 * microphone, unless the person says they are wearing headphones (D-244):
 * then the design is heard, lowered as it will be under the voice. The
 * microphone asks for echo cancellation either way. The take is laid over the video from where it started as an
 * ordinary audio clip with its own media, so it is saved, counted, uploaded
 * with the design and mixed into the export like any other sound, and it is
 * one undoable step.
 *
 * The recording never leaves the device except as part of the person's own
 * saved design.
 */

export type VoicePhase = 'idle' | 'asking' | 'countIn' | 'recording' | 'saving';

export type VoiceOverState = {
  readonly phase: VoicePhase;
  /** 3, 2, 1 during the count-in. */
  readonly count: number;
  /** Where on the video the take starts. */
  readonly startMs: number;
  /** How long the video has played under the take. */
  readonly elapsedMs: number;
  /** The take being recorded again, when Re-record was pressed. */
  readonly replaceId: string | null;
};

export const useVoiceOver = create<VoiceOverState>(() => ({
  phase: 'idle',
  count: COUNT_IN_SECONDS,
  startMs: 0,
  elapsedMs: 0,
  replaceId: null,
}));

/** Whether the studio is busy with a take, and so silent. */
export function isTakeActive(phase: VoicePhase): boolean {
  return phase !== 'idle';
}

let session: VoiceOverSession | null = null;

/**
 * Starts a take: a new one from the playhead, or `replaceId`'s again from
 * where it starts. Called straight from the button's press, so the browser
 * sees the microphone asked for in answer to it.
 */
export function recordVoiceOver(replaceId: string | null = null): void {
  if (!session) return;
  void session.start(replaceId);
}

/** Stop: keeps the take (or, during the count-in, stops before anything is recorded). */
export function stopVoiceOver(): void {
  session?.stop();
}

/** Cancel: nothing is kept. */
export function cancelVoiceOver(): void {
  session?.cancel();
}

/** Mounted once by the studio, with its clock and media. */
export function attachVoiceOver(clock: PreviewClock, media: MediaStore): () => void {
  const mine = new VoiceOverSession(clock, media);
  session = mine;
  return () => {
    mine.cancel();
    if (session === mine) session = null;
  };
}

let mediaCounter = 0;

/** Its own media, named for where it starts; an own-upload id, so it is saved and counted as one. */
function voiceMediaId(): string {
  mediaCounter += 1;
  return `upload:${Date.now().toString(36)}:v${String(mediaCounter)}`;
}

class VoiceOverSession {
  readonly #clock: PreviewClock;
  readonly #media: MediaStore;
  #stream: MediaStream | null = null;
  #recorder: MediaRecorder | null = null;
  #chunks: Blob[] = [];
  #timers: number[] = [];
  #unsubscribe: (() => void) | null = null;
  #recorderStartedAt = 0;
  #playbackStartedAt = 0;
  #stoppedAt = 0;
  /** Bumped on every start and cancel, so a late answer from the browser is ignored. */
  #generation = 0;
  #onHidden = (): void => { if (document.visibilityState === 'hidden') this.stop(); };

  constructor(clock: PreviewClock, media: MediaStore) {
    this.#clock = clock;
    this.#media = media;
  }

  async start(replaceId: string | null): Promise<void> {
    if (useVoiceOver.getState().phase !== 'idle') return;
    const editor = useEditor.getState();
    const project = editor.project;
    if (project.mode !== 'motionAd') {
      editor.showToast('Voice-overs are for videos. Switch to Video to record one.');
      return;
    }
    // Absent where the page is not served securely, and in older browsers.
    const devices = navigator.mediaDevices as MediaDevices | undefined;
    if (typeof devices?.getUserMedia !== 'function' || typeof MediaRecorder === 'undefined') {
      editor.showToast(CANNOT_RECORD);
      return;
    }
    const videoMs = totalDurationMs(project);
    const replacing = replaceId !== null ? project.audio.find((c) => c.id === replaceId && c.voice === true) ?? null : null;
    const startMs = replacing ? Math.min(replacing.startMs, Math.max(0, videoMs - 1)) : takeStartMs(this.#clock.timeMs, videoMs);

    const generation = ++this.#generation;
    this.#clock.pause();
    useVoiceOver.setState({ phase: 'asking', count: COUNT_IN_SECONDS, startMs, elapsedMs: 0, replaceId: replacing?.id ?? null });

    let stream: MediaStream;
    try {
      // Asked for here, in answer to Record, and nowhere else.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (error) {
      if (generation !== this.#generation) return;
      this.#reset();
      useEditor.getState().showToast(micErrorMessage(error));
      return;
    }
    // Cancelled while the browser was asking.
    if (generation !== this.#generation) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    this.#stream = stream;

    const mimeType = recordingType((type) => MediaRecorder.isTypeSupported(type));
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, mimeType !== '' ? { mimeType } : undefined);
    } catch {
      this.#reset();
      useEditor.getState().showToast(CANNOT_RECORD);
      return;
    }
    this.#recorder = recorder;
    this.#chunks = [];
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) this.#chunks.push(event.data);
    });
    // The start event is when sound is actually being taken; the call is the fallback.
    this.#recorderStartedAt = performance.now();
    recorder.addEventListener('start', () => { this.#recorderStartedAt = performance.now(); }, { once: true });
    recorder.start(250);

    // The count-in: the playhead waits where the take will start.
    this.#clock.setLoop(false);
    this.#clock.seek(startMs);
    useVoiceOver.setState({ phase: 'countIn', count: COUNT_IN_SECONDS });
    document.addEventListener('visibilitychange', this.#onHidden);
    for (let step = 1; step <= COUNT_IN_SECONDS; step++) {
      this.#timers.push(window.setTimeout(() => {
        if (generation !== this.#generation) return;
        if (step < COUNT_IN_SECONDS) useVoiceOver.setState({ count: COUNT_IN_SECONDS - step });
        else this.#roll(startMs);
      }, step * 1000));
    }
  }

  /** The count-in is over: the video plays and the take begins. */
  #roll(startMs: number): void {
    this.#clock.seek(startMs);
    this.#clock.play();
    this.#playbackStartedAt = performance.now();
    useVoiceOver.setState({ phase: 'recording', elapsedMs: 0 });
    // The video reaching its end, or anything else stopping it, ends the take.
    this.#unsubscribe = this.#clock.subscribe(() => {
      if (!this.#clock.playing && useVoiceOver.getState().phase === 'recording') this.stop();
    });
    this.#timers.push(window.setInterval(() => {
      useVoiceOver.setState({ elapsedMs: performance.now() - this.#playbackStartedAt });
    }, 200));
  }

  stop(): void {
    const { phase } = useVoiceOver.getState();
    if (phase === 'asking' || phase === 'countIn') {
      this.cancel();
      return;
    }
    if (phase !== 'recording') return;
    this.#stoppedAt = performance.now();
    this.#clearTimers();
    this.#clock.pause();
    useVoiceOver.setState({ phase: 'saving' });
    const recorder = this.#recorder;
    const generation = this.#generation;
    if (!recorder || recorder.state === 'inactive') {
      void this.#keep(generation);
      return;
    }
    recorder.addEventListener('stop', () => { void this.#keep(generation); }, { once: true });
    recorder.stop();
  }

  cancel(): void {
    const { phase, startMs } = useVoiceOver.getState();
    if (phase === 'idle') return;
    this.#generation++;
    // Before the clock is paused: its listener would otherwise take the pause for the video ending, and keep the take.
    this.#clearTimers();
    const recorder = this.#recorder;
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* already stopping */ }
    }
    this.#clock.pause();
    this.#clock.seek(startMs);
    this.#reset();
  }

  /** The take is in: turn it into WAV, store it, lay it on the timeline. */
  async #keep(generation: number): Promise<void> {
    if (generation !== this.#generation) return;
    const { startMs, replaceId } = useVoiceOver.getState();
    const type = this.#recorder?.mimeType ?? '';
    const recording = new Blob(this.#chunks, type !== '' ? { type } : {});
    const timing = { recorderStartedAt: this.#recorderStartedAt, playbackStartedAt: this.#playbackStartedAt, stoppedAt: this.#stoppedAt };
    this.#releaseMicrophone();
    const editor = useEditor.getState();
    try {
      const decoded = await new OfflineAudioContext(1, 1, VOICE_SAMPLE_RATE).decodeAudioData(await recording.arrayBuffer());
      const videoMs = totalDurationMs(editor.project);
      const kept = takeWindow({ ...timing, recordedMs: decoded.duration * 1000, startMs, videoMs });
      if (kept === null) {
        this.#reset();
        editor.showToast('That take was too short to keep, so nothing was added.');
        return;
      }
      const wav = await voiceWav(decoded, kept.offsetMs, kept.durationMs);
      const id = voiceMediaId();
      const entry = await decodeAudio(wav, { id, name: `Voice-over at ${clockText(startMs)}.wav` });
      if (generation !== this.#generation) return;
      this.#media.set(entry);

      const project = useEditor.getState().project;
      const old = replaceId !== null ? project.audio.find((c) => c.id === replaceId) : undefined;
      const fresh = actions.makeVoiceClip(id, { startMs, durationMs: entry.durationMs ?? kept.durationMs });
      // Re-recording keeps the take's level and its music setting.
      const clip: AudioClip = old
        ? { ...fresh, gainDb: old.gainDb, ...(old.duck === false ? { duck: false } : {}) }
        : fresh;
      const s = useEditor.getState();
      s.dispatch(old ? actions.replaceAudio(old.id, clip, 'Re-record voice-over') : actions.addAudio(clip, 'Record voice-over'));
      s.endInteraction();
      s.selectAudio(clip.id);
      this.#clock.seek(startMs);
      this.#reset();
      s.showToast(old ? 'Voice-over recorded again.' : `Voice-over added from ${clockText(startMs)}.`);
    } catch (error) {
      console.error('Could not keep the voice-over.', error);
      this.#reset();
      editor.showToast('The recording could not be read, so nothing was added. Please try again.');
    }
  }

  #clearTimers(): void {
    for (const timer of this.#timers) { window.clearTimeout(timer); window.clearInterval(timer); }
    this.#timers = [];
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }

  #releaseMicrophone(): void {
    for (const track of this.#stream?.getTracks() ?? []) track.stop();
    this.#stream = null;
  }

  /** Back to the studio as it was: microphone off, playback looping, no take in hand. */
  #reset(): void {
    this.#clearTimers();
    this.#releaseMicrophone();
    document.removeEventListener('visibilitychange', this.#onHidden);
    this.#recorder = null;
    this.#chunks = [];
    this.#clock.setLoop(true);
    useVoiceOver.setState({ phase: 'idle', count: COUNT_IN_SECONDS, elapsedMs: 0, replaceId: null });
  }
}

/**
 * The kept part of a recording as WAV: mono, at the voice rate. An offline
 * context does the cut, the mix to one channel and the change of rate in one
 * render.
 */
async function voiceWav(decoded: AudioBuffer, offsetMs: number, durationMs: number): Promise<Blob> {
  const frames = Math.max(1, Math.round((durationMs / 1000) * VOICE_SAMPLE_RATE));
  const ctx = new OfflineAudioContext(1, frames, VOICE_SAMPLE_RATE);
  const source = ctx.createBufferSource();
  source.buffer = decoded;
  source.connect(ctx.destination);
  source.start(0, offsetMs / 1000, durationMs / 1000);
  const rendered = await ctx.startRendering();
  return encodeWav([rendered.getChannelData(0)], VOICE_SAMPLE_RATE);
}
